package cli

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/hakupao/worklog/collector/internal/harvest"
	"github.com/hakupao/worklog/collector/internal/py/pyjson"
)

// ---- reporting: which runs send an event ----

// diagBodies are the bodies of the POST /api/diag/collector requests.
func diagBodies(t *testing.T, s *stub) []*pyjson.Object {
	t.Helper()
	var out []*pyjson.Object
	for _, q := range s.requests() {
		if q.Method == "POST" && q.URI == "/api/diag/collector" {
			out = append(out, q.JSON(t))
		}
	}
	return out
}

func acceptDiag() *route {
	return on("POST", `^/api/diag/collector$`, jsonReply(200, `{"id":"E7K2Z"}`))
}

// logWorld has one session to ingest, with these answers ahead of FakeClient's. Summaries succeed.
func logWorld(t *testing.T, routes ...*route) (*world, *stub, []string) {
	s := newStub(t, append(routes, fakeClientRoutes(`{"unassigned": 0}`)...)...)
	w := newWorld(t, s.srv.URL, "machine=\"mac\"\n[harvest]\nmin_active_minutes = 0\n", "api_token=\"tok\"\n")
	w.runner.answer = func(string) (string, int) { return "s", 0 }
	claude, _ := writeLog(t, w)
	return w, s, []string{"harvest", "--claude-root", claude, "--codex-root", t.TempDir()}
}

func count(t *testing.T, o *pyjson.Object, key string) pyjson.Value {
	t.Helper()
	counts, ok := get(t, o, "counts").(*pyjson.Object)
	if !ok {
		t.Fatalf("counts in %s", pyjson.Compact(o))
	}
	return get(t, counts, key)
}

func TestHarvestWithARejectedSessionReportsOnce(t *testing.T) {
	w, s, args := logWorld(t, acceptDiag(), on("POST", `^/api/ingest/sessions$`, jsonReply(400, `{"error":"invalid"}`)))
	if code, _, errOut := w.run(args...); code != 0 {
		t.Fatalf("exit %d: %s", code, errOut)
	}
	got := diagBodies(t, s)
	if len(got) != 1 {
		t.Fatalf("reports %d: %v", len(got), s.calls())
	}
	b := got[0]
	if get(t, b, "machine") != "mac" || get(t, b, "job") != "harvest" || get(t, b, "phase") != "ingest" || get(t, b, "version") != Version {
		t.Fatalf("body %s", pyjson.Compact(b))
	}
	if !contains(pyjson.Str(get(t, b, "error")), "rejected=1") || count(t, b, "rejected") != pyjson.Int(1) {
		t.Fatalf("body %s", pyjson.Compact(b))
	}
}

func TestHarvestWithALostSessionReportsOnce(t *testing.T) {
	w, s, args := logWorld(t, acceptDiag(), on("POST", `^/api/ingest/sessions$`, jsonReply(400, `{"error":"invalid"}`)))
	writeFile(t, w.outbox(), "a file, so nothing can be parked")
	code, out, errOut := w.run(args...)
	if code != 0 || !contains(out, "lost=1") {
		t.Fatalf("exit %d, stdout %q, stderr %q", code, out, errOut)
	}
	got := diagBodies(t, s)
	if len(got) != 1 || count(t, got[0], "lost") != pyjson.Int(1) {
		t.Fatalf("reports %v", s.calls())
	}
}

func TestParkedAloneIsNotReported(t *testing.T) {
	w, s, args := logWorld(t, acceptDiag(), on("POST", `^/api/ingest/sessions$`, jsonReply(503, `{}`)))
	code, out, _ := w.run(args...)
	if code != 0 || !contains(out, "parked=1") {
		t.Fatalf("exit %d, stdout %q", code, out)
	}
	if got := diagBodies(t, s); len(got) != 0 {
		t.Fatalf("reports %v", s.calls())
	}
}

func TestFallbackAloneIsNotReported(t *testing.T) {
	w, s, args := logWorld(t, acceptDiag())
	w.runner.answer = func(string) (string, int) { return "", 1 }
	code, out, _ := w.run(args...)
	if code != 0 || !contains(out, "fallback=1") {
		t.Fatalf("exit %d, stdout %q", code, out)
	}
	for _, b := range diagBodies(t, s) {
		if get(t, b, "job") == "harvest" {
			t.Fatalf("reported %s", pyjson.Compact(b))
		}
	}
}

func TestAHealthyHarvestSendsNothing(t *testing.T) {
	w, s, args := logWorld(t, acceptDiag())
	if code, _, _ := w.run(args...); code != 0 {
		t.Fatalf("exit %d", code)
	}
	if got := diagBodies(t, s); len(got) != 0 {
		t.Fatalf("reports %v", s.calls())
	}
}

func TestHarvestThatCouldNotReadTasksReportsAndKeepsItsExit(t *testing.T) {
	w, s, args := logWorld(t, acceptDiag(), on("GET", `^/api/tasks$`, jsonReply(500, `{}`)))
	code, out, _ := w.run(args...)
	if code != 2 || out != "" {
		t.Fatalf("exit %d, stdout %q", code, out)
	}
	got := diagBodies(t, s)
	if len(got) != 1 || get(t, got[0], "job") != "harvest" || get(t, got[0], "phase") != "collect" {
		t.Fatalf("reports %v", s.calls())
	}
}

func TestAHeldLockIsASkipNotAFailure(t *testing.T) {
	w, s, args := logWorld(t, acceptDiag())
	old := acquireLock
	acquireLock = func(string, time.Time, time.Duration, func(int) bool) (func(), string, error) {
		return func() {}, "pid 1", harvest.ErrLocked
	}
	t.Cleanup(func() { acquireLock = old })
	if code, _, _ := w.run(args...); code != 2 {
		t.Fatalf("exit %d", code)
	}
	if got := diagBodies(t, s); len(got) != 0 {
		t.Fatalf("reports %v", s.calls())
	}
}

func TestRefreshMetaFailureReports(t *testing.T) {
	w, s, roots := metaWorld(t, jsonReply(400, `{}`))
	if code, _, _ := w.run(append([]string{"harvest", "--refresh-meta"}, roots...)...); code != 2 {
		t.Fatalf("exit %d", code)
	}
	got := diagBodies(t, s)
	if len(got) != 1 || get(t, got[0], "phase") != "refresh-meta" {
		t.Fatalf("reports %v", s.calls())
	}
}

// Review Focus: a server without the route, or no server at all, changes nothing a run shows.
func TestAReportThatFailsLeavesHarvestExactlyAsItWas(t *testing.T) {
	rejected := on("POST", `^/api/ingest/sessions$`, jsonReply(400, `{"error":"invalid"}`))
	run := func(diagReply reply) (int, string) {
		w, _, args := logWorld(t, on("POST", `^/api/diag/collector$`, diagReply), rejected)
		code, out, _ := w.run(args...)
		if files := jsonFiles(t, w.outbox()); len(files) != 0 {
			t.Fatalf("outbox %v", files)
		}
		return code, out
	}
	okCode, okOut := run(jsonReply(200, `{"id":"E7K2Z"}`))
	for _, r := range []reply{
		{status: 404, ctype: "text/plain", body: "404 Not Found"},
		jsonReply(500, `{}`),
		{status: 200, ctype: "text/html", body: "<html>login</html>"},
	} {
		if code, out := run(r); code != okCode || out != okOut {
			t.Fatalf("answer %d: exit %d stdout %q, want %d %q", r.status, code, out, okCode, okOut)
		}
	}
}

func TestOfflineHarvestIsUnchangedAndParksNoReport(t *testing.T) {
	w := cliWorld(t, deadURL(t))
	start := time.Now()
	code, out, _ := w.run(append([]string{"harvest"}, emptyRoots(t)...)...)
	if code != 2 || out != "" {
		t.Fatalf("exit %d, stdout %q", code, out)
	}
	if took := time.Since(start); took > time.Second {
		t.Fatalf("took %v", took)
	}
	if files := jsonFiles(t, w.outbox()); len(files) != 0 {
		t.Fatalf("outbox %v", files)
	}
}

func TestReviewFailureReportsUnderItsJobName(t *testing.T) {
	w, s := apiWorld(t, acceptDiag(), on("GET", `^/api/reviews/`, jsonReply(500, `{}`)))
	code, out, _ := w.run("review", "--week", "2026-W39")
	if code != 2 || out != "review: 2026-W39 unreachable\n" {
		t.Fatalf("exit %d, stdout %q", code, out)
	}
	got := diagBodies(t, s)
	if len(got) != 1 || get(t, got[0], "job") != "review" || get(t, got[0], "error") != "unreachable" {
		t.Fatalf("reports %v", s.calls())
	}
}

func TestPlanJudgeFailureReportsUnderItsJobName(t *testing.T) {
	w, s := apiWorld(t, acceptDiag(), on("GET", `/judge-input$`, jsonReply(500, `{}`)))
	code, out, _ := w.run("plan", "judge", "--date", "2026-10-02")
	if code != 2 || out != "plan: 2026-10-02 unreachable\n" {
		t.Fatalf("exit %d, stdout %q", code, out)
	}
	got := diagBodies(t, s)
	if len(got) != 1 || get(t, got[0], "job") != "plan-judge" || get(t, got[0], "error") != "unreachable" {
		t.Fatalf("reports %v", s.calls())
	}
}

func TestAJobWithNothingWrongSendsNothing(t *testing.T) {
	w, s := apiWorld(t, acceptDiag())
	if code, _, _ := w.run("plan", "judge", "--date", "2026-10-02"); code != 0 {
		t.Fatalf("exit %d", code)
	}
	if got := diagBodies(t, s); len(got) != 0 {
		t.Fatalf("reports %v", s.calls())
	}
}

func TestACrashReportsWithoutTheHomeDirectoryAndStillExits1(t *testing.T) {
	w, s := apiWorld(t, acceptDiag(), on("GET", `^/api/reviews/`, jsonReply(404, `{"error":"no review"}`)))
	w.runner.answer = func(string) (string, int) { panic(errors.New("bad file " + w.userHome + "/x.txt")) }
	code, _, errOut := w.run("review", "--week", "2026-W39")
	if code != 1 || !contains(errOut, "worklog: unexpected error") {
		t.Fatalf("exit %d, stderr %q", code, errOut)
	}
	got := diagBodies(t, s)
	if len(got) != 1 || get(t, got[0], "phase") != "panic" {
		t.Fatalf("reports %v", s.calls())
	}
	if e := pyjson.Str(get(t, got[0], "error")); contains(e, w.userHome) || !contains(e, "~/x.txt") {
		t.Fatalf("error %q", e)
	}
}

func TestASideJobFailureInsideHarvestReportsUnderItsOwnName(t *testing.T) {
	w, s := sideJobWorld(t)
	w.runner.answer = panicOn("<files>", errors.New("bug"))
	code, out, _ := w.run(append([]string{"harvest"}, emptyRoots(t)...)...)
	if code != 0 || !strings.HasPrefix(out, "new=") {
		t.Fatalf("exit %d, stdout %q", code, out)
	}
	var jobs []string
	for _, b := range diagBodies(t, s) {
		jobs = append(jobs, pyjson.Str(get(t, b, "job")))
	}
	// The judge's "ok" from the fake claude is no JSON, so plan-judge fails too: each once, under its own name.
	if !slices.Equal(jobs, []string{"plan-judge", "deliverables"}) {
		t.Fatalf("jobs %v (%v)", jobs, s.calls())
	}
}

// ---- wl diag ----

const (
	diagSummary = `{"since":"2026-10-12T03:00:00.000Z","current_version":"wk-2","groups":[
		{"name":"pdf.render","kind":"op","version":"wk-2","count":3,"fails":1,"p50_ms":3200,"p50_ok":4100,"max_ms":9000},
		{"name":"pdf.render","kind":"op","version":"wk-1","count":9,"fails":0,"p50_ms":2100,"max_ms":4000},
		{"name":"client","kind":"client","version":"page-9","count":1,"fails":1,"p50_ms":null,"max_ms":null},
		{"name":"harvest","kind":"collector","version":"wl-v1","count":1,"fails":1,"p50_ms":null,"max_ms":12}]}`
	failRow  = `{"id":"E7K2Z","at":"2026-10-13T02:00:02.000Z","kind":"request","name":"GET /api/reports/:week/pdf","outcome":"fail","status":502,"ms":3300,"steps":null,"error":"browser refused","stack":"at f (x.ts:1)","context":null,"version":"wk-2"}`
	opRow    = `{"id":"E7K2Z","at":"2026-10-13T02:00:01.000Z","kind":"op","name":"pdf.render","outcome":"fail","status":null,"ms":3200,"steps":{"fonts":10,"launch":1200},"error":"browser refused","stack":null,"context":{"week":"2026-W42","lang":"zh"},"version":"wk-2"}`
	startRow = `{"id":"E7K2Z","at":"2026-10-13T02:00:00.000Z","kind":"op","name":"pdf.render","outcome":"started","status":null,"ms":null,"steps":null,"error":null,"stack":null,"context":null,"version":"wk-2"}`
)

func started(id, at string) string {
	return `{"id":"` + id + `","at":"` + at + `","kind":"op","name":"compose.generate","outcome":"started","status":null,"ms":null,"steps":null,"error":null,"stack":null,"context":null,"version":"wk-2"}`
}

func events(rows ...string) reply { return jsonReply(200, `{"events":[`+strings.Join(rows, ",")+`]}`) }

// diagWorld answers the diagnostics API; routes come first so a test picks its own answers.
func diagWorld(t *testing.T, routes ...*route) (*world, *stub) {
	s := newStub(t, append(routes,
		on("GET", `^/api/diag/summary`, jsonReply(200, diagSummary)),
		on("GET", `^/api/diag/events`, events()))...)
	return cliWorld(t, s.srv.URL), s
}

func TestWlDiagDefaultsToTheSummaryAndTheFailures(t *testing.T) {
	w, s := diagWorld(t, on("GET", `outcome=fail`, events(failRow, opRow)))
	code, out, errOut := w.run("diag")
	if code != 0 {
		t.Fatalf("exit %d: %s", code, errOut)
	}
	calls := s.calls()
	if !slices.Contains(calls, "GET /api/diag/summary") || !slices.Contains(calls, "GET /api/diag/events?outcome=fail") {
		t.Fatalf("calls %v", calls)
	}
	for _, want := range []string{"current Worker version: wk-2", "pdf.render", "E7K2Z", "browser refused", "p50=3200ms", "ok_p50=4100ms", "fail=1"} {
		if !contains(out, want) {
			t.Fatalf("no %q in\n%s", want, out)
		}
	}
}

func TestWlDiagLabelsWhoseVersionEachRowCarries(t *testing.T) {
	w, _ := diagWorld(t)
	_, out, _ := w.run("diag")
	for _, want := range []string{"worker:wk-2 (current)", "page:page-9", "wl:wl-v1"} {
		if !contains(out, want) {
			t.Fatalf("no %q in\n%s", want, out)
		}
	}
	for _, wrong := range []string{"worker:wk-1 (current)", "page-9 (current)", "worker:page-9", "worker:wl-v1"} {
		if contains(out, wrong) {
			t.Fatalf("%q in\n%s", wrong, out)
		}
	}
}

func TestWlDiagIDMergesItsRowsOldestFirst(t *testing.T) {
	w, s := diagWorld(t, on("GET", `id=E7K2`, events(failRow, opRow, startRow)))
	code, out, errOut := w.run("diag", "E7K2Z")
	if code != 0 {
		t.Fatalf("exit %d: %s", code, errOut)
	}
	if got := s.calls(); !slices.Equal(got, []string{"GET /api/diag/events?id=E7K2Z"}) {
		t.Fatalf("calls %v", got)
	}
	for _, want := range []string{"fonts=10", "launch=1200", "error: browser refused", "at f (x.ts:1)", "worker:wk-2", "status=502", `"week": "2026-W42"`} {
		if !contains(out, want) {
			t.Fatalf("no %q in\n%s", want, out)
		}
	}
	if strings.Index(out, "pdf.render") > strings.Index(out, "GET /api/reports") {
		t.Fatalf("not oldest first:\n%s", out)
	}
	if contains(out, "未结束") {
		t.Fatalf("a run with a result is finished:\n%s", out)
	}
}

func TestWlDiagIDShowsARunThatNeverEnded(t *testing.T) {
	w, _ := diagWorld(t, on("GET", `id=ABCDE`, events(started("ABCDE", "2026-10-13T02:54:00.000Z"))))
	code, out, _ := w.run("diag", "ABCDE")
	if code != 0 || !contains(out, "未结束") {
		t.Fatalf("exit %d:\n%s", code, out)
	}
}

func TestARunStartedLessThanFiveMinutesAgoIsNotUnfinished(t *testing.T) {
	w, _ := diagWorld(t, on("GET", `id=ABCDE`, events(started("ABCDE", "2026-10-13T02:56:00.000Z"))))
	_, out, _ := w.run("diag", "ABCDE")
	if contains(out, "未结束") {
		t.Fatalf("%s", out)
	}
}

func TestWlDiagDefaultListsUnfinishedRuns(t *testing.T) {
	w, s := diagWorld(t, on("GET", `kind=op`, events(startRow, started("ABCDE", "2026-10-13T01:00:00.000Z"))))
	_, out, _ := w.run("diag")
	if !slices.Contains(s.calls(), "GET /api/diag/events?kind=op&limit=200") {
		t.Fatalf("calls %v", s.calls())
	}
	if !contains(out, "未结束") || !contains(out, "ABCDE") {
		t.Fatalf("%s", out)
	}
}

func TestWlDiagUnknownIDExitsNonZero(t *testing.T) {
	w, _ := diagWorld(t)
	code, _, errOut := w.run("diag", "ZZZZZ")
	if code == 0 || !contains(errOut, "ZZZZZ") {
		t.Fatalf("exit %d, stderr %q", code, errOut)
	}
}

func TestWlDiagNameAndSinceAreSentToTheServer(t *testing.T) {
	w, s := diagWorld(t, on("GET", `name=pdf.render`, events(opRow)))
	code, out, _ := w.run("diag", "--name", "pdf.render", "--since", "7d")
	if code != 0 || !contains(out, "pdf.render") {
		t.Fatalf("exit %d:\n%s", code, out)
	}
	if got := s.calls(); !slices.Equal(got, []string{"GET /api/diag/events?name=pdf.render&since=7d"}) {
		t.Fatalf("calls %v", got)
	}
}

func TestWlDiagFailAndSince(t *testing.T) {
	w, s := diagWorld(t, on("GET", `outcome=fail`, events(failRow)))
	code, out, _ := w.run("diag", "--fail", "--since", "2h")
	if code != 0 || !contains(out, "browser refused") {
		t.Fatalf("exit %d:\n%s", code, out)
	}
	calls := s.calls()
	if !slices.Contains(calls, "GET /api/diag/events?outcome=fail&since=2h") || !slices.Contains(calls, "GET /api/diag/events?kind=op&limit=200&since=2h") {
		t.Fatalf("calls %v", calls)
	}
	if slices.Contains(calls, "GET /api/diag/summary") {
		t.Fatalf("calls %v", calls)
	}
}

func TestWlDiagSaysWhenTheListWasCutOff(t *testing.T) {
	w, _ := diagWorld(t, on("GET", `outcome=fail`, events(slices.Repeat([]string{failRow}, serverPage)...)))
	if _, out, _ := w.run("diag", "--fail"); !contains(out, "only the newest 50") {
		t.Fatalf("%s", out)
	}
}

func TestWlDiagSinceAloneNarrowsTheDefaultView(t *testing.T) {
	w, s := diagWorld(t)
	w.run("diag", "--since", "7d")
	if !slices.Contains(s.calls(), "GET /api/diag/summary?since=7d") || !slices.Contains(s.calls(), "GET /api/diag/events?outcome=fail&since=7d") {
		t.Fatalf("calls %v", s.calls())
	}
}

func TestWlDiagJSONIsTheRawData(t *testing.T) {
	w, _ := diagWorld(t, on("GET", `outcome=fail`, events(opRow)), on("GET", `id=E7K2Z`, events(opRow)))
	_, out, _ := w.run("diag", "--json")
	v, err := pyjson.Decode([]byte(out))
	if err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	o := v.(*pyjson.Object)
	summary := get(t, o, "summary").(*pyjson.Object)
	if get(t, summary, "current_version") != "wk-2" || len(get(t, o, "events").([]pyjson.Value)) != 1 {
		t.Fatalf("%s", out)
	}
	get(t, o, "unfinished")

	_, out, _ = w.run("diag", "E7K2Z", "--json")
	v, err = pyjson.Decode([]byte(out))
	if err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	rows := get(t, v.(*pyjson.Object), "events").([]pyjson.Value)
	if len(rows) != 1 || get(t, rows[0].(*pyjson.Object), "stack") != nil {
		t.Fatalf("%s", out)
	}
}

func TestWlDiagAgainstAServerWithoutTheRouteSaysSo(t *testing.T) {
	s := newStub(t) // every request: 404 text/plain
	w := cliWorld(t, s.srv.URL)
	for _, args := range [][]string{{"diag"}, {"diag", "E7K2Z"}, {"diag", "--fail"}, {"diag", "--json"}} {
		code, out, errOut := w.run(args...)
		if code == 0 || out != "" || !contains(errOut, "/api/diag") || !contains(errOut, "deployed") {
			t.Fatalf("%v: exit %d, stdout %q, stderr %q", args, code, out, errOut)
		}
	}
}

func TestWlDiagWhenTheServerCannotBeReached(t *testing.T) {
	w := cliWorld(t, deadURL(t))
	code, out, errOut := w.run("diag")
	if code == 0 || out != "" || !contains(errOut, "reach") {
		t.Fatalf("exit %d, stdout %q, stderr %q", code, out, errOut)
	}
}

func TestWlDiagWhenAccessAnswersWithItsLoginPage(t *testing.T) {
	s := newStub(t, on("GET", `.`, reply{status: 200, ctype: "text/html", body: "<html>"}))
	w := cliWorld(t, s.srv.URL)
	code, _, errOut := w.run("diag")
	if code == 0 || !contains(errOut, "JSON") {
		t.Fatalf("exit %d, stderr %q", code, errOut)
	}
}

func TestWlDiagRejectsAnIDWithListFilters(t *testing.T) {
	w, s := diagWorld(t)
	for _, args := range [][]string{{"diag", "E7K2Z", "--name", "x"}, {"diag", "E7K2Z", "--fail"}} {
		if code, _, _ := w.run(args...); code != 2 {
			t.Fatalf("%v: exit %d", args, code)
		}
	}
	if len(s.calls()) != 0 {
		t.Fatalf("calls %v", s.calls())
	}
}

func TestWlDiagTakesAtMostOneID(t *testing.T) {
	w, _ := diagWorld(t)
	if code, _, errOut := w.run("diag", "A", "B"); code != 2 || !contains(errOut, "unexpected extra argument") {
		t.Fatalf("exit %d, stderr %q", code, errOut)
	}
}

func TestWlDiagHelpShowsTheOptionalID(t *testing.T) {
	w, _ := diagWorld(t)
	if _, out, _ := w.run("diag", "--help"); !contains(out, "wl diag [OPTIONS] [ID]") || !contains(out, "--json") {
		t.Fatalf("%s", out)
	}
	if _, out, _ := w.run("--help"); !contains(out, "diag") {
		t.Fatalf("%s", out)
	}
}
