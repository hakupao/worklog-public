package cli

import (
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/hakupao/worklog/collector/internal/api"
	"github.com/hakupao/worklog/collector/internal/harvest"
	"github.com/hakupao/worklog/collector/internal/py/pyjson"
	"github.com/hakupao/worklog/collector/internal/rt"
)

// ---- reporting a failed job (design 2026-11-02 §4.4) ----

// jobReport is one run of one job: it sends at most one event, however many ways the run fails.
type jobReport struct {
	env   *rt.Env
	c     *api.Client
	job   string
	start time.Time
	sent  bool
}

func newJobReport(env *rt.Env, c *api.Client, job string) *jobReport {
	return &jobReport{env: env, c: c, job: job, start: env.Now()}
}

func (r *jobReport) fail(phase, errText string, counts map[string]int) {
	if r.sent {
		return
	}
	r.sent = true
	r.c.ReportDiag(r.job, phase, errText, r.env.Now().Sub(r.start).Milliseconds(), counts)
}

// onPanic is deferred by a job: the crash is reported and carries on to Main, which prints it.
func (r *jobReport) onPanic() {
	if p := recover(); p != nil {
		r.fail("panic", fmt.Sprint(p), nil)
		panic(p)
	}
}

// sideJobFailure is the name a side job reports under, and whether this result is a failure. A
// result of a side job that did its work, or had none, is not.
func sideJobFailure(job, result string) (string, bool) {
	switch result {
	case "unreachable", "llm-failed", "bad-output", "rejected", "partial", harvest.ResultPanic:
	default:
		return "", false
	}
	if job == "plan_today" || job == "plan_yesterday" {
		return "plan-judge", true
	}
	return job, true
}

// ---- wl diag ----

// unfinishedAfter is how long a started row may go without its result (design §4.2).
const unfinishedAfter = 5 * time.Minute

// opsLimit is how many op rows are read to find unfinished runs. Newest first, so a result row is
// always newer than its started row: a page that cuts off loses old runs, never a run's result.
const opsLimit = 200

// serverPage is what GET /api/diag/events returns when no limit is asked for.
const serverPage = 50

func runDiag(env *rt.Env, p *parsed) int {
	id := ""
	if len(p.args) > 0 {
		id = p.args[0]
	}
	name, hasName := p.last("--name")
	if id != "" && (hasName || p.flags["--fail"]) {
		return usage(env, &usageError{"wl diag", "an ID shows everything under it: it takes no --name or --fail"}, false)
	}
	_, c, code := setup(env)
	if code != 0 {
		return code
	}
	since, _ := p.last("--since")
	view := diagView{env: env, c: c, since: since, asJSON: p.flags["--json"]}
	switch {
	case id != "":
		return view.one(id)
	case hasName:
		return view.list(name, p.flags["--fail"])
	case p.flags["--fail"]:
		return view.list("", true)
	}
	return view.overview()
}

// diagView is one wl diag invocation.
type diagView struct {
	env    *rt.Env
	c      *api.Client
	since  string
	asJSON bool
}

func (v diagView) failed(err error) int {
	v.env.Warnf("worklog: wl diag: %v", err)
	return 2
}

// events reads rows, with --since added to the filters.
func (v diagView) events(q url.Values) ([]*pyjson.Object, *pyjson.Object, error) {
	if v.since != "" {
		q.Set("since", v.since)
	}
	body, err := v.c.DiagEvents(q)
	if err != nil {
		return nil, nil, err
	}
	raw, _ := body.Get("events")
	list, isList := raw.([]pyjson.Value)
	if !isList {
		return nil, nil, fmt.Errorf("the answer had no list of events")
	}
	rows := make([]*pyjson.Object, 0, len(list))
	for _, x := range list {
		if o, ok := x.(*pyjson.Object); ok {
			rows = append(rows, o)
		}
	}
	return rows, body, nil
}

// unfinishedOps reads the operation rows, for a view whose own rows leave out the started ones.
func (v diagView) unfinishedOps(name string) ([]*pyjson.Object, error) {
	q := url.Values{"kind": {"op"}, "limit": {fmt.Sprint(opsLimit)}}
	if name != "" {
		q.Set("name", name)
	}
	rows, _, err := v.events(q)
	if err != nil {
		return nil, err
	}
	return unfinished(rows, v.env.Now()), nil
}

// overview is plain wl diag: the summary, the failures, the runs that never ended.
func (v diagView) overview() int {
	summary, err := v.c.DiagSummary(v.since)
	if err != nil {
		return v.failed(err)
	}
	fails, _, err := v.events(url.Values{"outcome": {"fail"}})
	if err != nil {
		return v.failed(err)
	}
	open, err := v.unfinishedOps("")
	if err != nil {
		return v.failed(err)
	}
	if v.asJSON {
		o := pyjson.NewObject()
		o.Set("summary", summary)
		o.Set("events", values(fails))
		o.Set("unfinished", values(open))
		v.printJSON(o)
		return 0
	}
	v.printSummary(summary)
	v.printRows("failures", fails)
	v.printUnfinished(open)
	return 0
}

// list is --name and/or --fail.
func (v diagView) list(name string, failsOnly bool) int {
	q := url.Values{}
	if name != "" {
		q.Set("name", name)
	}
	if failsOnly {
		q.Set("outcome", "fail")
	}
	rows, _, err := v.events(q)
	if err != nil {
		return v.failed(err)
	}
	open := unfinished(rows, v.env.Now())
	if failsOnly {
		if open, err = v.unfinishedOps(name); err != nil {
			return v.failed(err)
		}
	}
	if v.asJSON {
		o := pyjson.NewObject()
		o.Set("events", values(rows))
		o.Set("unfinished", values(open))
		v.printJSON(o)
		return 0
	}
	title := "events"
	if failsOnly {
		title = "failures"
	}
	v.printRows(title, rows)
	v.printUnfinished(open)
	return 0
}

// one is wl diag ID: every row of that number, oldest first.
func (v diagView) one(id string) int {
	rows, body, err := v.events(url.Values{"id": {id}})
	if err != nil {
		return v.failed(err)
	}
	if len(rows) == 0 {
		if v.asJSON {
			v.printJSON(body)
		}
		v.env.Warnf("worklog: wl diag: nothing recorded under %s (events are kept 30 days)", id)
		return 1
	}
	open := unfinished(rows, v.env.Now())
	if v.asJSON {
		body.Set("unfinished", values(open))
		v.printJSON(body)
		return 0
	}
	for i := len(rows) - 1; i >= 0; i-- {
		v.printRow(rows[i])
	}
	v.printUnfinished(open)
	return 0
}

// unfinished are the started rows with no result of their id and name, old enough not to be running.
func unfinished(rows []*pyjson.Object, now time.Time) []*pyjson.Object {
	key := func(o *pyjson.Object) string { return text(o, "id") + "\x00" + text(o, "name") }
	done := map[string]bool{}
	for _, o := range rows {
		if text(o, "outcome") != "started" {
			done[key(o)] = true
		}
	}
	var out []*pyjson.Object
	for _, o := range rows {
		if text(o, "outcome") != "started" || done[key(o)] {
			continue
		}
		if at, err := time.Parse(time.RFC3339, text(o, "at")); err == nil && now.Sub(at) > unfinishedAfter {
			out = append(out, o)
		}
	}
	return out
}

func values(rows []*pyjson.Object) []pyjson.Value {
	out := make([]pyjson.Value, len(rows))
	for i, o := range rows {
		out[i] = o
	}
	return out
}

// text is a string or number field as it reads; "" for null or absent.
func text(o *pyjson.Object, k string) string {
	x, _ := o.Get(k)
	switch x.(type) {
	case nil:
		return ""
	case string, pyjson.Int, pyjson.Float, pyjson.BigInt:
		return pyjson.Str(x)
	}
	return string(pyjson.Dumps(x, pyjson.Unicode()))
}

// versionLabel says whose version this is: a Worker deployment, a page build and a wl build are
// different numberings and must never be read against each other.
func versionLabel(kind, version string) string {
	switch kind {
	case "client":
		return "page:" + version
	case "collector":
		return "wl:" + version
	}
	return "worker:" + version
}

func (v diagView) printJSON(o pyjson.Value) {
	out(v.env, "%s", pyjson.Dumps(o, pyjson.Unicode()))
}

func (v diagView) printSummary(s *pyjson.Object) {
	current := text(s, "current_version")
	out(v.env, "summary since %s; current Worker version: %s", text(s, "since"), current)
	raw, _ := s.Get("groups")
	groups, _ := raw.([]pyjson.Value)
	if len(groups) == 0 {
		out(v.env, "  no events")
	}
	for _, x := range groups {
		g, ok := x.(*pyjson.Object)
		if !ok {
			continue
		}
		kind, version := text(g, "kind"), text(g, "version")
		label := versionLabel(kind, version)
		if kind != "client" && kind != "collector" && version == current {
			label += " (current)"
		}
		line := fmt.Sprintf("  %s  %s  n=%s fail=%s", text(g, "name"), label, text(g, "count"), text(g, "fails"))
		if p50 := text(g, "p50_ms"); p50 != "" {
			line += " p50=" + p50 + "ms"
		}
		if ok := text(g, "p50_ok"); ok != "" {
			line += " ok_p50=" + ok + "ms"
		}
		if m := text(g, "max_ms"); m != "" {
			line += " max=" + m + "ms"
		}
		out(v.env, "%s", line)
	}
}

// printRows is a list of events, one line each, newest first as they came.
func (v diagView) printRows(title string, rows []*pyjson.Object) {
	out(v.env, "%s: %d, newest first", title, len(rows))
	for _, o := range rows {
		line := "  " + text(o, "id") + "  " + rowHead(o)
		if e := text(o, "error"); e != "" {
			line += "  " + oneLine(e, 200)
		}
		out(v.env, "%s", line)
	}
	if len(rows) == serverPage {
		out(v.env, "  only the newest %d came back; narrow it with --since or --name", serverPage)
	}
	if len(rows) > 0 {
		out(v.env, "  wl diag ID shows one in full")
	}
}

func (v diagView) printUnfinished(rows []*pyjson.Object) {
	for _, o := range rows {
		out(v.env, "未结束: %s %s started %s with no result: the runtime may have killed it, see Workers Logs",
			text(o, "id"), text(o, "name"), text(o, "at"))
	}
}

// printRow is one event in full.
func (v diagView) printRow(o *pyjson.Object) {
	out(v.env, "%s  id=%s", rowHead(o), text(o, "id"))
	if raw, _ := o.Get("steps"); raw != nil {
		if steps, ok := raw.(*pyjson.Object); ok && steps.Len() > 0 {
			parts := make([]string, 0, steps.Len())
			for _, k := range steps.Keys() {
				parts = append(parts, k+"="+text(steps, k))
			}
			out(v.env, "  steps: %s", strings.Join(parts, " "))
		}
	}
	if e := text(o, "error"); e != "" {
		out(v.env, "  error: %s", e)
	}
	if s := text(o, "stack"); s != "" {
		out(v.env, "  stack:")
		for _, l := range strings.Split(s, "\n") {
			out(v.env, "    %s", strings.TrimSpace(l))
		}
	}
	if c := text(o, "context"); c != "" {
		out(v.env, "  context: %s", c)
	}
}

// rowHead is what every row shows: when, what, how it ended, how long, on which version.
func rowHead(o *pyjson.Object) string {
	line := fmt.Sprintf("%s  %s %s  %s", text(o, "at"), text(o, "kind"), text(o, "name"), text(o, "outcome"))
	if s := text(o, "status"); s != "" {
		line += " status=" + s
	}
	if ms := text(o, "ms"); ms != "" {
		line += " " + ms + "ms"
	}
	return line + "  " + versionLabel(text(o, "kind"), text(o, "version"))
}

func oneLine(s string, max int) string {
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > max {
		return string(r[:max]) + "…"
	}
	return s
}
