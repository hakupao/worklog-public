package antigravity

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/hakupao/worklog/collector/internal/py/pyjson"
	"github.com/hakupao/worklog/collector/internal/rt"
	"github.com/hakupao/worklog/collector/internal/session"
)

// ---- synthetic protobuf ------------------------------------------------------------------------
//
// Every fixture is built here: no real conversation database is ever committed (PLAN D10).

func appendVarint(b []byte, v uint64) []byte {
	for v >= 0x80 {
		b = append(b, byte(v)|0x80)
		v >>= 7
	}
	return append(b, byte(v))
}

func cat(parts ...[]byte) []byte { return bytes.Join(parts, nil) }

// pv is a varint field, pb a length-delimited one holding parts, ps a string field.
func pv(num int, v uint64) []byte { return appendVarint(appendVarint(nil, uint64(num)<<3), v) }
func pb(num int, parts ...[]byte) []byte {
	body := cat(parts...)
	return append(appendVarint(appendVarint(nil, uint64(num)<<3|2), uint64(len(body))), body...)
}
func ps(num int, s string) []byte { return pb(num, []byte(s)) }

type fstep struct {
	typ           int
	meta, payload []byte
}

// base is the epoch second fixture steps count from: 2026-11-25T02:00:00Z.
const base = 1795572000

func tsMeta(sec int64, nanos uint64, extra ...[]byte) []byte {
	return cat(append([][]byte{pb(1, pv(1, uint64(base+sec)), pv(2, nanos))}, extra...)...)
}

func usageOf(enum, in, out, cache, think uint64) []byte {
	return pb(9, pv(1, enum), pv(2, in), pv(3, out), pv(5, cache), pv(9, think), pv(10, out-think))
}

func userStep(sec int64, text string) fstep {
	return fstep{stepUser, tsMeta(sec, 0), cat(pv(1, stepUser), pb(19, ps(2, text), ps(3, "rendered "+text)))}
}

// modelStep is a model response with visible text (none when ""), usage (none when nil) and calls.
func modelStep(sec int64, text string, usage []byte, calls ...[]byte) fstep {
	inner := [][]byte{ps(3, "thinking summary")}
	if text != "" {
		inner = append(inner, ps(1, text))
	}
	inner = append(inner, calls...)
	meta := tsMeta(sec, 500_000_000)
	if usage != nil {
		meta = cat(meta, usage)
	}
	return fstep{stepModel, meta, cat(pv(1, stepModel), pb(20, inner...))}
}

func call(name, args string) []byte {
	return pb(7, ps(1, "call_1"), ps(2, name), ps(3, args))
}

// agentStep is an agent message naming target at 114.4.3 ("" for none).
func agentStep(sec int64, target string) fstep {
	var inner [][]byte
	inner = append(inner, ps(1, "from"), ps(2, "body"))
	if target != "" {
		inner = append(inner, pb(4, ps(3, target)))
	}
	return fstep{stepAgent, tsMeta(sec, 0), cat(pv(1, stepAgent), pb(114, inner...))}
}

func toolResult(sec int64) fstep {
	return fstep{132, tsMeta(sec, 0), cat(pv(1, 132), ps(140, "tool output"))}
}

func traj(cwdURL, sid string) []byte {
	var parts [][]byte
	if cwdURL != "" {
		parts = append(parts, pb(1, ps(1, cwdURL)))
	}
	if sid != "" {
		parts = append(parts, ps(6, sid))
	}
	return cat(parts...)
}

func gen(enum uint64, name string) []byte {
	return pb(1, pb(4, pv(1, enum), pv(2, 1)), ps(19, name))
}

type fixture struct {
	traj  []byte
	gens  [][]byte
	steps []fstep
	sql   []string // run after the rows are in (a DROP TABLE, say)
}

// schema is the real conversation database's (the tables this package reads, and two it does not).
const schema = "CREATE TABLE `trajectory_meta` (`trajectory_id` text,`cascade_id` text,`trajectory_type` integer,`source` integer,PRIMARY KEY (`trajectory_id`));" +
	"CREATE TABLE `steps` (`idx` integer,`step_type` integer NOT NULL DEFAULT 0,`status` integer NOT NULL DEFAULT 0,`has_subtrajectory` numeric NOT NULL DEFAULT false,`metadata` blob,`error_details` blob,`permissions` blob,`task_details` blob,`render_info` blob,`step_payload` blob,`step_format` integer NOT NULL DEFAULT 0,PRIMARY KEY (`idx`));" +
	"CREATE TABLE `gen_metadata` (`idx` integer,`data` blob,`size` integer NOT NULL DEFAULT 0,PRIMARY KEY (`idx`));" +
	"CREATE TABLE `parent_references` (`idx` integer,`data` blob,PRIMARY KEY (`idx`));" +
	"CREATE TABLE `trajectory_metadata_blob` (`id` text DEFAULT \"main\",`data` blob,PRIMARY KEY (`id`));"

// writeDB writes fx to path as a closed WAL-mode database, as Antigravity leaves one.
func writeDB(t *testing.T, path string, fx fixture) {
	t.Helper()
	uri, err := fileURI(path) // a plain name would lose everything after a "?"
	if err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", uri)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	stmts := []string{"PRAGMA journal_mode=WAL", schema}
	for _, s := range stmts {
		if _, err := db.Exec(s); err != nil {
			t.Fatal(err)
		}
	}
	if fx.traj != nil {
		mustExec(t, db, "INSERT INTO trajectory_metadata_blob (id, data) VALUES ('main', ?)", fx.traj)
	}
	for i, g := range fx.gens {
		mustExec(t, db, "INSERT INTO gen_metadata (idx, data) VALUES (?, ?)", i, g)
	}
	for i, s := range fx.steps {
		mustExec(t, db, "INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (?, ?, 3, ?, ?)", i, s.typ, s.meta, s.payload)
	}
	for _, s := range fx.sql {
		mustExec(t, db, s)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path + "-wal"); err == nil {
		t.Fatalf("%s-wal left after close", path)
	}
}

func mustExec(t *testing.T, db *sql.DB, q string, args ...any) {
	t.Helper()
	if _, err := db.Exec(q, args...); err != nil {
		t.Fatalf("%s: %v", q, err)
	}
}

func setMtime(t *testing.T, path string, sec int64) {
	t.Helper()
	m := time.Unix(base+sec, 0)
	if err := os.Chtimes(path, m, m); err != nil {
		t.Fatal(err)
	}
}

type harness struct {
	env    *rt.Env
	stderr *bytes.Buffer
}

func newHarness(t *testing.T) *harness {
	errBuf := &bytes.Buffer{}
	return &harness{env: &rt.Env{Stdout: &bytes.Buffer{}, Stderr: errBuf, Home: "/Users/me", GOOS: "darwin",
		Now: time.Now, Getenv: func(string) string { return "" }}, stderr: errBuf}
}

func (h *harness) collect(root string, f Filter) []*session.RawSession {
	var out []*session.RawSession
	IterSessionsFiltered(root, nil, f, h.env, func(s *session.RawSession) { out = append(out, s) })
	return out
}

func tokensJSON(s *session.RawSession) string {
	if s.Tokens == nil {
		return "null"
	}
	return string(pyjson.Compact(s.Tokens.Value()))
}

// snapshot is every file in dir with its size and mtime.
func snapshot(t *testing.T, dir string) []string {
	t.Helper()
	es, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, e := range es {
		fi, err := e.Info()
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, fmt.Sprintf("%s %d %s", e.Name(), fi.Size(), fi.ModTime().Format(time.RFC3339Nano)))
	}
	return out
}

// snapshotBytes is snapshot with each file's content digest. On Windows a -shm an open writer locks
// cannot be read, so its bytes are left out there.
func snapshotBytes(t *testing.T, dir string) []string {
	t.Helper()
	out := snapshot(t, dir)
	for i, line := range out {
		name, _, _ := strings.Cut(line, " ")
		if runtime.GOOS == "windows" && strings.HasSuffix(name, "-shm") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		out[i] += fmt.Sprintf(" %x", sha256.Sum256(b))
	}
	return out
}

// ---- fixtures ----------------------------------------------------------------------------------

const (
	mainID  = "aaaaaaaa-0000-4000-8000-000000000001"
	childID = "bbbbbbbb-0000-4000-8000-000000000002"
)

func mainFixture() fixture {
	return fixture{
		traj: traj("file:///Users/me/My%20Project/%E6%A1%88%E4%BB%B6", mainID),
		gens: [][]byte{gen(1532, "gemini-4-neon"), gen(1427, "gemini-4-carbon")},
		steps: []fstep{
			userStep(0, "fix the chart"),
			modelStep(1, "", usageOf(1532, 100, 30, 1000, 20),
				call("read_file", `{"Path":"/Users/me/My Project/案件/a.js"}`),
				call("write_file", `{"Path":"/Users/me/My Project/案件/out.md","Content":"x"}`)),
			toolResult(2),
			modelStep(3, "", usageOf(1427, 50, 10, 0, 5),
				call("edit_file", `{"Path":"src/app.js","Target":"a","Replacement":"b"}`),
				call("edit_file", `not json`),
				call("write_file", `{"Path":"/Users/me/.gemini/antigravity-cli/brain/x/scratch.py"}`)),
			modelStep(4, "done, see out.md", usageOf(9999, 7, 3, 0, 1)),
			agentStep(5, mainID+"/task-4"),
			userStep(600, "   "), // blank input is no message
			userStep(3600, "thanks"),
		},
	}
}

// ---- tests -------------------------------------------------------------------------------------

func TestMainSessionParse(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, mainID+".db")
	writeDB(t, path, mainFixture())
	setMtime(t, path, 7200)
	h := newHarness(t)
	got := h.collect(dir, Filter{})
	if len(got) != 1 {
		t.Fatalf("got %d sessions, want 1; stderr %q", len(got), h.stderr)
	}
	s := got[0]
	if s.Agent != "antigravity" || s.SessionID != mainID || s.Path != path || s.Mtime != float64(base+7200) {
		t.Fatalf("got %s %s %s %v", s.Agent, s.SessionID, s.Path, s.Mtime)
	}
	if s.Cwd != "/Users/me/My Project/案件" {
		t.Fatalf("cwd %q", s.Cwd)
	}
	var msgs []string
	for _, m := range s.Messages {
		msgs = append(msgs, m.Role+"|"+m.Text+"|"+m.TS.ISOFormat())
	}
	want := []string{
		"user|fix the chart|2026-11-25T02:00:00+00:00",
		"assistant|done, see out.md|2026-11-25T02:00:04.500000+00:00",
		"user|thanks|2026-11-25T03:00:00+00:00",
	}
	if !reflect.DeepEqual(msgs, want) {
		t.Fatalf("messages\n got %q\nwant %q", msgs, want)
	}
	if session.Turns(s.Messages) != 2 {
		t.Fatalf("turns %d", session.Turns(s.Messages))
	}
	wantFiles := []string{"/Users/me/My Project/案件/out.md", "/Users/me/My Project/案件/src/app.js"}
	if !reflect.DeepEqual(s.FilesWritten, wantFiles) {
		t.Fatalf("files %q", s.FilesWritten)
	}
	wantTok := `{"by_model":{"gemini-4-neon":{"input":100,"output":30,"cache_read":1000,"cache_write_5m":0,"cache_write_1h":0,"reasoning":20},` +
		`"gemini-4-carbon":{"input":50,"output":10,"cache_read":0,"cache_write_5m":0,"cache_write_1h":0,"reasoning":5},` +
		`"antigravity-model-9999":{"input":7,"output":3,"cache_read":0,"cache_write_5m":0,"cache_write_1h":0,"reasoning":1}},"subagent":{}}`
	if tokensJSON(s) != wantTok {
		t.Fatalf("tokens\n got %s\nwant %s", tokensJSON(s), wantTok)
	}
	if s.Artifacts == nil || len(s.Artifacts) != 0 {
		t.Fatalf("artifacts %#v", s.Artifacts)
	}
	if h.stderr.Len() != 0 {
		t.Fatalf("stderr %q", h.stderr)
	}
}

// The session id is the file name's, whatever trajectory field 6 says (or lacks): two main
// conversations can never share one.
func TestSessionIDIsTheFileName(t *testing.T) {
	dir := t.TempDir()
	none := mainFixture()
	none.traj = traj("file:///w", "")
	writeDB(t, filepath.Join(dir, mainID+".db"), none)
	other := mainFixture()
	other.traj = traj("file:///w", mainID)
	otherID := "ffffffff-0000-4000-8000-000000000006"
	writeDB(t, filepath.Join(dir, otherID+".db"), other)
	var ids []string
	for _, s := range newHarness(t).collect(dir, Filter{}) {
		ids = append(ids, s.SessionID+" "+s.Cwd)
	}
	if want := []string{mainID + " /w", otherID + " /w"}; !reflect.DeepEqual(ids, want) {
		t.Fatalf("got %q", ids)
	}
}

func TestSessionWithoutUsageHasNilTokens(t *testing.T) {
	dir := t.TempDir()
	writeDB(t, filepath.Join(dir, mainID+".db"), fixture{traj: traj("file:///w", mainID),
		steps: []fstep{userStep(0, "hi"), modelStep(1, "hello", nil)}})
	got := newHarness(t).collect(dir, Filter{})
	if len(got) != 1 || got[0].Tokens != nil {
		t.Fatalf("got %+v", got)
	}
}

func childFixture(parentAt114, parentAt6 string, enum uint64, in uint64) fixture {
	return fixture{
		traj: cat(traj("file:///w", parentAt6), pb(4, ps(1, "research"))),
		gens: [][]byte{gen(1531, "gemini-4-hydrogen")},
		steps: []fstep{
			agentStep(0, parentAt114),
			modelStep(1, "child report", usageOf(enum, in, 2, 3, 1), call("write_file", `{"Path":"/w/child.md"}`)),
			toolResult(2),
		},
	}
}

func TestSubagentConversationsFoldIntoTheirParent(t *testing.T) {
	dir := t.TempDir()
	parent := filepath.Join(dir, mainID+".db")
	writeDB(t, parent, mainFixture())
	setMtime(t, parent, 100)
	// Named at 114.4.3 (and at trajectory field 6, as real subagent databases do).
	c1 := filepath.Join(dir, childID+".db")
	writeDB(t, c1, childFixture(mainID, mainID, 1531, 1000))
	setMtime(t, c1, 900)
	// Named at trajectory field 6 only.
	c2 := filepath.Join(dir, "cccccccc-0000-4000-8000-000000000003.db")
	writeDB(t, c2, childFixture("", mainID, 1532, 10))
	setMtime(t, c2, 500)
	// An orphan: its parent's database is gone. It yields nothing and adds to nobody.
	orphan := filepath.Join(dir, "dddddddd-0000-4000-8000-000000000004.db")
	writeDB(t, orphan, childFixture("eeeeeeee-0000-4000-8000-000000000005", "eeeeeeee-0000-4000-8000-000000000005", 1531, 77777))
	setMtime(t, orphan, 99999)

	h := newHarness(t)
	var kept []float64
	got := h.collect(dir, Filter{Keep: func(_ string, m float64) bool { kept = append(kept, m); return true }})
	if len(got) != 1 || got[0].SessionID != mainID {
		t.Fatalf("got %d sessions; stderr %q", len(got), h.stderr)
	}
	s := got[0]
	if s.Mtime != float64(base+900) || !reflect.DeepEqual(kept, []float64{s.Mtime}) {
		t.Fatalf("mtime %v, Keep saw %v", s.Mtime, kept)
	}
	// Children in file-name order. c2's own gen_metadata names only 1531, so its 1532 is unknown
	// there: model names are per database.
	want := `{"by_model":{"gemini-4-neon":{"input":100,"output":30,"cache_read":1000,"cache_write_5m":0,"cache_write_1h":0,"reasoning":20},` +
		`"gemini-4-carbon":{"input":50,"output":10,"cache_read":0,"cache_write_5m":0,"cache_write_1h":0,"reasoning":5},` +
		`"antigravity-model-9999":{"input":7,"output":3,"cache_read":0,"cache_write_5m":0,"cache_write_1h":0,"reasoning":1},` +
		`"gemini-4-hydrogen":{"input":1000,"output":2,"cache_read":3,"cache_write_5m":0,"cache_write_1h":0,"reasoning":1},` +
		`"antigravity-model-1532":{"input":10,"output":2,"cache_read":3,"cache_write_5m":0,"cache_write_1h":0,"reasoning":1}},` +
		`"subagent":{"gemini-4-hydrogen":{"input":1000,"output":2,"cache_read":3,"cache_write_5m":0,"cache_write_1h":0,"reasoning":1},` +
		`"antigravity-model-1532":{"input":10,"output":2,"cache_read":3,"cache_write_5m":0,"cache_write_1h":0,"reasoning":1}}}`
	if tokensJSON(s) != want {
		t.Fatalf("tokens\n got %s\nwant %s", tokensJSON(s), want)
	}
	if want := "worklog: dropped subagent conversation " + orphan + ": its parent \"eeeeeeee-0000-4000-8000-000000000005\" is not a conversation in this directory\n"; h.stderr.String() != want {
		t.Fatalf("stderr %q", h.stderr)
	}
}

// A subagent's subagent counts for the main conversation at the top of the chain; a chain that loops
// or ends nowhere is dropped with a warning.
func TestNestedSubagentsClimbToTheTopAndCyclesAreDropped(t *testing.T) {
	dir := t.TempDir()
	writeDB(t, filepath.Join(dir, mainID+".db"), fixture{traj: traj("file:///w", mainID),
		steps: []fstep{userStep(0, "hi"), modelStep(1, "hello", nil)}})
	writeDB(t, filepath.Join(dir, childID+".db"), childFixture(mainID, mainID, 1531, 5))
	grand := filepath.Join(dir, "cccccccc-0000-4000-8000-000000000003.db")
	writeDB(t, grand, childFixture(childID, childID, 1531, 7))
	setMtime(t, grand, 999)
	loopA := filepath.Join(dir, "dddddddd-0000-4000-8000-00000000000a.db")
	loopB := filepath.Join(dir, "dddddddd-0000-4000-8000-00000000000b.db")
	writeDB(t, loopA, childFixture("dddddddd-0000-4000-8000-00000000000b", "", 1531, 1))
	writeDB(t, loopB, childFixture("dddddddd-0000-4000-8000-00000000000a", "", 1531, 1))
	for _, p := range []string{filepath.Join(dir, mainID+".db"), filepath.Join(dir, childID+".db"), loopA, loopB} {
		setMtime(t, p, 1) // the grandchild is the newest
	}
	h := newHarness(t)
	got := h.collect(dir, Filter{})
	if len(got) != 1 || got[0].Mtime != float64(base+999) {
		t.Fatalf("got %+v", got)
	}
	want := `{"by_model":{"gemini-4-hydrogen":{"input":12,"output":4,"cache_read":6,"cache_write_5m":0,"cache_write_1h":0,"reasoning":2}},` +
		`"subagent":{"gemini-4-hydrogen":{"input":12,"output":4,"cache_read":6,"cache_write_5m":0,"cache_write_1h":0,"reasoning":2}}}`
	if tokensJSON(got[0]) != want {
		t.Fatalf("tokens %s", tokensJSON(got[0]))
	}
	lines := strings.Split(strings.TrimSpace(h.stderr.String()), "\n")
	if len(lines) != 2 || !strings.Contains(lines[0], loopA) || !strings.Contains(lines[1], loopB) {
		t.Fatalf("stderr %q", lines)
	}
}

func TestParentWithoutUsageGetsItsSubagentsTokens(t *testing.T) {
	dir := t.TempDir()
	writeDB(t, filepath.Join(dir, mainID+".db"), fixture{traj: traj("file:///w", mainID),
		steps: []fstep{userStep(0, "hi"), modelStep(1, "hello", nil)}})
	writeDB(t, filepath.Join(dir, childID+".db"), childFixture(mainID, mainID, 1531, 5))
	got := newHarness(t).collect(dir, Filter{})
	want := `{"by_model":{"gemini-4-hydrogen":{"input":5,"output":2,"cache_read":3,"cache_write_5m":0,"cache_write_1h":0,"reasoning":1}},` +
		`"subagent":{"gemini-4-hydrogen":{"input":5,"output":2,"cache_read":3,"cache_write_5m":0,"cache_write_1h":0,"reasoning":1}}}`
	if len(got) != 1 || tokensJSON(got[0]) != want {
		t.Fatalf("got %+v", got)
	}
}

func TestMtimeTakesTheWal(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, mainID+".db")
	writeDB(t, path, mainFixture())
	setMtime(t, path, 100)
	m, err := mtime(path)
	if err != nil || m != float64(base+100) {
		t.Fatalf("without -wal: %v %v", m, err)
	}
	if err := os.WriteFile(path+"-wal", nil, 0o644); err != nil {
		t.Fatal(err)
	}
	setMtime(t, path+"-wal", 300)
	if m, err := mtime(path); err != nil || m != float64(base+300) {
		t.Fatalf("with a newer -wal: %v %v", m, err)
	}
	setMtime(t, path+"-wal", 50)
	if m, err := mtime(path); err != nil || m != float64(base+100) {
		t.Fatalf("with an older -wal: %v %v", m, err)
	}
}

// A closed database is opened immutable: plain mode=ro would create empty -wal and -shm files next
// to the user's database.
func TestReadingAClosedDatabaseCreatesNoFile(t *testing.T) {
	dir := t.TempDir()
	writeDB(t, filepath.Join(dir, mainID+".db"), mainFixture())
	writeDB(t, filepath.Join(dir, childID+".db"), childFixture(mainID, mainID, 1531, 5))
	before := snapshot(t, dir)
	if got := newHarness(t).collect(dir, Filter{}); len(got) != 1 {
		t.Fatalf("got %d sessions", len(got))
	}
	if after := snapshot(t, dir); !reflect.DeepEqual(before, after) {
		t.Fatalf("directory changed\nbefore %q\n after %q", before, after)
	}
}

// The control for the test above: what plain mode=ro does to a closed WAL database on this SQLite.
func TestPlainReadOnlyWouldCreateFiles(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, mainID+".db")
	writeDB(t, path, mainFixture())
	uri, _ := fileURI(path)
	db, err := sql.Open("sqlite", uri+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	var n int
	err = db.QueryRow("SELECT count(*) FROM steps").Scan(&n)
	db.Close()
	_, walErr := os.Stat(path + "-wal")
	if err == nil && walErr != nil {
		t.Fatalf("plain mode=ro read a closed WAL database without creating -wal; immutable=1 may no longer be needed")
	}
}

// A -wal without its -shm (a crash, a copy) is read immutable too: mode=ro would create the -shm.
func TestAWalWithoutShmCreatesNoFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, mainID+".db")
	writeDB(t, path, mainFixture())
	if err := os.WriteFile(path+"-wal", nil, 0o644); err != nil {
		t.Fatal(err)
	}
	before := snapshot(t, dir)
	if got := newHarness(t).collect(dir, Filter{}); len(got) != 1 {
		t.Fatalf("got %d sessions", len(got))
	}
	if after := snapshot(t, dir); !reflect.DeepEqual(before, after) {
		t.Fatalf("directory changed\nbefore %q\n after %q", before, after)
	}
}

// A conversation Antigravity checkpointed and let go can leave an empty -wal and its -shm behind (seen
// on real data). Everything is in the database then; mode=ro would rebuild the -shm and move its mtime.
func TestAnEmptyWalAndShmLeftBehindAreNotTouched(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, mainID+".db")
	writeDB(t, path, mainFixture())
	// What Antigravity leaves: an empty -wal and a 32 KiB -shm (here zeroed, a stale index to rebuild).
	if err := os.WriteFile(path+"-wal", nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path+"-shm", make([]byte, 32768), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, suffix := range []string{"", "-wal", "-shm"} {
		setMtime(t, path+suffix, 10)
	}
	before := snapshot(t, dir)
	if got := newHarness(t).collect(dir, Filter{}); len(got) != 1 {
		t.Fatalf("got %d sessions", len(got))
	}
	if after := snapshot(t, dir); !reflect.DeepEqual(before, after) {
		t.Fatalf("directory changed\nbefore %q\n after %q", before, after)
	}
}

// An open conversation (a writer holding the database, its newest steps only in the -wal) is read as
// a concurrent reader: the newest steps are seen, and no file is created, removed or touched.
func TestReadingAnOpenDatabaseSeesTheWalAndTouchesNothing(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, mainID+".db")
	writeDB(t, path, mainFixture())
	w, err := sql.Open("sqlite", path+"?_pragma=journal_mode(WAL)&_pragma=wal_autocheckpoint(0)")
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	w.SetMaxOpenConns(1)
	s := userStep(7200, "one more thing")
	mustExec(t, w, "INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (100, ?, 3, ?, ?)", s.typ, s.meta, s.payload)
	if _, err := os.Stat(path + "-wal"); err != nil {
		t.Fatalf("the writer has no -wal: %v", err)
	}
	// Steady mtimes, so a touch would show.
	for _, suffix := range []string{"", "-wal", "-shm"} {
		setMtime(t, path+suffix, 10)
	}
	before := snapshotBytes(t, dir)
	got := newHarness(t).collect(dir, Filter{})
	// Read from a copy: every file here keeps its bytes and its mtime, and none appears or goes.
	if after := snapshotBytes(t, dir); !reflect.DeepEqual(before, after) {
		t.Fatalf("directory changed\nbefore %q\n after %q", before, after)
	}
	if len(got) != 1 || got[0].Messages[len(got[0].Messages)-1].Text != "one more thing" {
		t.Fatalf("the -wal's step was not read: %+v", got)
	}
}

// A copy whose source moved while it was taken is torn: warned, not Empty, and read on the next run.
func TestATornCopyIsRetriedNextRun(t *testing.T) {
	tmp := t.TempDir() // copies go here, so the leftover check sees only this test's
	t.Setenv("TMPDIR", tmp)
	t.Setenv("TMP", tmp)
	t.Setenv("TEMP", tmp)
	dir := t.TempDir()
	path := filepath.Join(dir, mainID+".db")
	writeDB(t, path, mainFixture())
	w, err := sql.Open("sqlite", path+"?_pragma=journal_mode(WAL)&_pragma=wal_autocheckpoint(0)")
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	w.SetMaxOpenConns(1)
	s := userStep(7200, "one more thing")
	mustExec(t, w, "INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (100, ?, 3, ?, ?)", s.typ, s.meta, s.payload)
	n := 0
	copied = func(string) {
		n++
		setMtime(t, path+"-wal", int64(n)) // Antigravity writing meanwhile
	}
	t.Cleanup(func() { copied = nil })
	h := newHarness(t)
	var empties []string
	if got := h.collect(dir, Filter{Empty: func(p string, _ float64) { empties = append(empties, p) }}); len(got) != 0 || len(empties) != 0 {
		t.Fatalf("got %d, empties %q", len(got), empties)
	}
	if !strings.Contains(h.stderr.String(), "changed while it was being copied") {
		t.Fatalf("stderr %q", h.stderr)
	}
	copied = nil
	if got := newHarness(t).collect(dir, Filter{}); len(got) != 1 {
		t.Fatalf("next run: got %d", len(got))
	}
	if left, _ := filepath.Glob(filepath.Join(tmp, "wl-antigravity-*")); len(left) != 0 {
		t.Fatalf("copies left behind: %q", left)
	}
}

func TestABadConversationIsWarnedAndSkippedAlone(t *testing.T) {
	dir := t.TempDir()
	writeDB(t, filepath.Join(dir, mainID+".db"), mainFixture())

	truncated := mainFixture()
	truncated.steps[0].payload = truncated.steps[0].payload[:len(truncated.steps[0].payload)-3]
	truncatedPath := filepath.Join(dir, "11111111-0000-4000-8000-000000000001.db")
	writeDB(t, truncatedPath, truncated)

	noGen := mainFixture()
	noGen.sql = []string{"DROP TABLE gen_metadata"}
	noGenPath := filepath.Join(dir, "22222222-0000-4000-8000-000000000002.db")
	writeDB(t, noGenPath, noGen)

	badTraj := mainFixture()
	badTraj.traj = []byte{0x0a, 0x7f, 0x01} // a length running past the end
	badTrajPath := filepath.Join(dir, "33333333-0000-4000-8000-000000000003.db")
	writeDB(t, badTrajPath, badTraj)

	notSQLite := filepath.Join(dir, "44444444-0000-4000-8000-000000000004.db")
	if err := os.WriteFile(notSQLite, []byte("not a database at all, just text long enough to have a header"), 0o644); err != nil {
		t.Fatal(err)
	}

	h := newHarness(t)
	var empties []string
	got := h.collect(dir, Filter{Empty: func(p string, _ float64) { empties = append(empties, p) }})
	if len(got) != 1 || got[0].SessionID != mainID {
		t.Fatalf("got %d sessions", len(got))
	}
	lines := strings.Split(strings.TrimSpace(h.stderr.String()), "\n")
	if len(lines) != 4 {
		t.Fatalf("want one warning per bad database, got %q", lines)
	}
	// The bad trajectory and the non-database fail on the first open, the others when parsed.
	for i, p := range []string{badTrajPath, notSQLite, truncatedPath, noGenPath} {
		if !strings.HasPrefix(lines[i], "worklog: skipped unreadable log "+p+" (") {
			t.Fatalf("warning %d: %q", i, lines[i])
		}
	}
	if len(empties) != 0 {
		t.Fatalf("a decode failure is not an empty conversation: %q", empties)
	}
}

// A subagent that does not decode never will: its main conversation is yielded without its tokens,
// with one warning naming the subagent.
func TestASubagentThatDoesNotDecodeLosesOnlyItsTokens(t *testing.T) {
	dir := t.TempDir()
	writeDB(t, filepath.Join(dir, mainID+".db"), mainFixture())
	bad := childFixture(mainID, mainID, 1531, 5)
	bad.steps[1].meta = append(bad.steps[1].meta, 0x0a) // a key with no value
	badPath := filepath.Join(dir, childID+".db")
	writeDB(t, badPath, bad)
	h := newHarness(t)
	got := h.collect(dir, Filter{})
	if len(got) != 1 || strings.Contains(tokensJSON(got[0]), "hydrogen") {
		t.Fatalf("got %+v", got)
	}
	lines := strings.Split(strings.TrimSpace(h.stderr.String()), "\n")
	if len(lines) != 1 || !strings.HasPrefix(lines[0], "worklog: skipped unreadable log "+badPath+" (") {
		t.Fatalf("stderr %q", lines)
	}
}

// openWriter holds path open as Antigravity does mid-conversation: a non-empty -wal and its -shm, the
// files' mtimes set to base+sec.
func openWriter(t *testing.T, path string, sec int64) {
	t.Helper()
	w, err := sql.Open("sqlite", path+"?_pragma=journal_mode(WAL)&_pragma=wal_autocheckpoint(0)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { w.Close() })
	w.SetMaxOpenConns(1)
	s := toolResult(9)
	mustExec(t, w, "INSERT INTO steps (idx, step_type, status, metadata, step_payload) VALUES (100, ?, 3, ?, ?)", s.typ, s.meta, s.payload)
	for _, suffix := range []string{"", "-wal", "-shm"} {
		setMtime(t, path+suffix, sec)
	}
}

// tearOn makes the n-th copy of path torn (its -wal's mtime moves while it is copied).
func tearOn(t *testing.T, path string, n int) {
	seen := 0
	copied = func(p string) {
		if p == path {
			if seen++; seen == n {
				setMtime(t, path+"-wal", 5000)
			}
		}
	}
	t.Cleanup(func() { copied = nil })
}

// A subagent that cannot be read for a passing reason holds its main conversation back for the run
// (warned, never Empty), so it is read whole next run instead of being bookmarked without its tokens.
func TestAPassingSubagentFailureHoldsItsParentBack(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	t.Setenv("TMP", tmp)
	t.Setenv("TEMP", tmp)
	dir := t.TempDir()
	parent := filepath.Join(dir, mainID+".db")
	writeDB(t, parent, mainFixture())
	child := filepath.Join(dir, childID+".db")
	writeDB(t, child, childFixture(mainID, mainID, 1531, 5))
	openWriter(t, child, 500)
	tearOn(t, child, 2) // the head read is whole, the usage read torn
	h := newHarness(t)
	var empties []string
	got := h.collect(dir, Filter{Empty: func(p string, _ float64) { empties = append(empties, p) }})
	if len(got) != 0 || len(empties) != 0 {
		t.Fatalf("got %d, empties %q", len(got), empties)
	}
	lines := strings.Split(strings.TrimSpace(h.stderr.String()), "\n")
	if len(lines) != 2 || !strings.HasPrefix(lines[0], "worklog: skipped unreadable log "+child+" (") ||
		lines[1] != "worklog: skipped "+parent+" this run: a subagent conversation of it could not be read" {
		t.Fatalf("stderr %q", lines)
	}
	copied = nil
	if got := newHarness(t).collect(dir, Filter{}); len(got) != 1 || !strings.Contains(tokensJSON(got[0]), "hydrogen") {
		t.Fatalf("next run: %+v", got)
	}
}

// A database whose head cannot be read for a passing reason may be any session's subagent. A session
// whose combined mtime is at least that database's waits (a later fold would not move its mtime, so it
// would never be parsed again); an older one is yielded, since folding the database in next run moves
// its mtime and it is parsed again then.
func TestAPassingHeadFailureHoldsBackSessionsItCouldBelongTo(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	t.Setenv("TMP", tmp)
	t.Setenv("TEMP", tmp)
	dir := t.TempDir()
	older := filepath.Join(dir, mainID+".db")
	writeDB(t, older, mainFixture())
	setMtime(t, older, 100)
	newerID := "ffffffff-0000-4000-8000-000000000006"
	newer := filepath.Join(dir, newerID+".db")
	writeDB(t, newer, mainFixture())
	setMtime(t, newer, 900)
	child := filepath.Join(dir, childID+".db")
	writeDB(t, child, childFixture(mainID, mainID, 1531, 5))
	openWriter(t, child, 500)
	tearOn(t, child, 1)
	h := newHarness(t)
	var empties []string
	got := h.collect(dir, Filter{Empty: func(p string, _ float64) { empties = append(empties, p) }})
	if len(got) != 1 || got[0].SessionID != mainID || len(empties) != 0 {
		t.Fatalf("got %+v, empties %q", got, empties)
	}
	if !strings.Contains(h.stderr.String(), "worklog: skipped "+newer+" this run: another conversation could not be read yet, and may be its subagent") {
		t.Fatalf("stderr %q", h.stderr)
	}
}

func TestATimestampWithoutSecondsDropsTheMessage(t *testing.T) {
	dir := t.TempDir()
	noSec := userStep(0, "lost")
	noSec.meta = pb(1, pv(2, 5))
	zero := userStep(0, "zero")
	zero.meta = pb(1, pv(1, 0), pv(2, 0))
	writeDB(t, filepath.Join(dir, mainID+".db"), fixture{traj: traj("file:///w", mainID),
		steps: []fstep{noSec, zero, userStep(60, "kept")}})
	got := newHarness(t).collect(dir, Filter{})
	if len(got) != 1 || len(got[0].Messages) != 1 || got[0].Messages[0].Text != "kept" {
		t.Fatalf("got %+v", got)
	}
}

func TestATokenCountBeyondInt64SkipsTheConversation(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, mainID+".db")
	writeDB(t, path, fixture{traj: traj("file:///w", mainID),
		steps: []fstep{userStep(0, "hi"), modelStep(1, "hello", pb(9, pv(1, 1), pv(2, 1<<63)))}})
	h := newHarness(t)
	if got := h.collect(dir, Filter{}); len(got) != 0 {
		t.Fatalf("got %+v", got)
	}
	if !strings.HasPrefix(h.stderr.String(), "worklog: skipped unreadable log "+path+" (a token count of 9223372036854775808)") {
		t.Fatalf("stderr %q", h.stderr)
	}
}

func TestFilter(t *testing.T) {
	dir := t.TempDir()
	keptPath := filepath.Join(dir, mainID+".db")
	writeDB(t, keptPath, mainFixture())
	// Rejected by Keep: its payload is broken, so a parse would warn.
	broken := mainFixture()
	broken.steps[0].payload = []byte{0x0a}
	brokenPath := filepath.Join(dir, "11111111-0000-4000-8000-000000000001.db")
	writeDB(t, brokenPath, broken)
	setMtime(t, brokenPath, 42)
	// Kept, with no user or assistant text: Empty.
	emptyPath := filepath.Join(dir, "22222222-0000-4000-8000-000000000002.db")
	writeDB(t, emptyPath, fixture{traj: traj("file:///w", "22222222-0000-4000-8000-000000000002"),
		steps: []fstep{modelStep(0, "", usageOf(1, 1, 1, 1, 0)), toolResult(1)}})
	setMtime(t, emptyPath, 43)
	// No steps at all: Empty too.
	nothingPath := filepath.Join(dir, "33333333-0000-4000-8000-000000000003.db")
	writeDB(t, nothingPath, fixture{})

	h := newHarness(t)
	var skipped, empties []string
	got := h.collect(dir, Filter{
		Keep: func(p string, _ float64) bool { return p != brokenPath },
		Skip: func(p string, m float64, id string) {
			skipped = append(skipped, fmt.Sprintf("%s %d %s", p, int64(m)-base, id))
		},
		Empty: func(p string, m float64) { empties = append(empties, p) },
	})
	if len(got) != 1 || got[0].Path != keptPath {
		t.Fatalf("got %+v", got)
	}
	if want := []string{brokenPath + " 42 11111111-0000-4000-8000-000000000001"}; !reflect.DeepEqual(skipped, want) {
		t.Fatalf("skipped %q want %q", skipped, want)
	}
	if want := []string{emptyPath, nothingPath}; !reflect.DeepEqual(empties, want) {
		t.Fatalf("empties %q want %q", empties, want)
	}
	if h.stderr.Len() != 0 {
		t.Fatalf("a Keep-rejected database was parsed: %q", h.stderr)
	}
}

func TestSinceSkipsByTheCombinedMtime(t *testing.T) {
	dir := t.TempDir()
	parent := filepath.Join(dir, mainID+".db")
	writeDB(t, parent, mainFixture())
	setMtime(t, parent, 100)
	child := filepath.Join(dir, childID+".db")
	writeDB(t, child, childFixture(mainID, mainID, 1531, 5))
	setMtime(t, child, 300)
	h := newHarness(t)
	for _, c := range []struct {
		since float64
		want  int
	}{{base + 200, 1}, {base + 301, 0}} {
		var n int
		IterSessions(dir, &c.since, h.env, func(*session.RawSession) { n++ })
		if n != c.want {
			t.Fatalf("since %v: %d sessions, want %d", c.since-base, n, c.want)
		}
	}
}

func TestIterSessionsFilteredZeroFilterYieldsExactlyIterSessions(t *testing.T) {
	dir := t.TempDir()
	writeDB(t, filepath.Join(dir, mainID+".db"), mainFixture())
	writeDB(t, filepath.Join(dir, childID+".db"), childFixture(mainID, mainID, 1531, 5))
	h := newHarness(t)
	var a, b []string
	IterSessions(dir, nil, h.env, func(s *session.RawSession) { a = append(a, s.SessionID+tokensJSON(s)) })
	IterSessionsFiltered(dir, nil, Filter{}, h.env, func(s *session.RawSession) { b = append(b, s.SessionID+tokensJSON(s)) })
	if len(a) != 1 || !reflect.DeepEqual(a, b) {
		t.Fatalf("%q vs %q", a, b)
	}
}

func TestMissingRootYieldsNothingAndPrintsNothing(t *testing.T) {
	h := newHarness(t)
	got := h.collect(filepath.Join(t.TempDir(), "no", "such"), Filter{})
	if len(got) != 0 || h.stderr.Len() != 0 {
		t.Fatalf("got %d, stderr %q", len(got), h.stderr)
	}
}

func TestOtherFilesInTheRootAreIgnored(t *testing.T) {
	dir := t.TempDir()
	writeDB(t, filepath.Join(dir, mainID+".db"), mainFixture())
	for _, name := range []string{"notes.txt", "x.db-journal"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Mkdir(filepath.Join(dir, "sub.db"), 0o755); err != nil {
		t.Fatal(err)
	}
	h := newHarness(t)
	if got := h.collect(dir, Filter{}); len(got) != 1 || h.stderr.Len() != 0 {
		t.Fatalf("got %d, stderr %q", len(got), h.stderr)
	}
}

// A root whose path needs percent-encoding in a URI (space, #, ?, %) still opens.
func TestARootWithURICharactersOpens(t *testing.T) {
	name := "a b#c?d%20e"
	if runtime.GOOS == "windows" {
		name = "a b#c%20e" // no "?" in a Windows file name
	}
	dir := filepath.Join(t.TempDir(), name)
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeDB(t, filepath.Join(dir, mainID+".db"), mainFixture())
	h := newHarness(t)
	if got := h.collect(dir, Filter{}); len(got) != 1 || h.stderr.Len() != 0 {
		t.Fatalf("got %d, stderr %q", len(got), h.stderr)
	}
}

func TestFileURI(t *testing.T) {
	in, want := "/Users/me/a b#c?d%e/x.db", "file:///Users/me/a%20b%23c%3Fd%25e/x.db"
	if runtime.GOOS == "windows" {
		in, want = `C:\Users\me\a b#c%e\x.db`, "file:///C:/Users/me/a%20b%23c%25e/x.db"
	}
	if got, err := fileURI(in); err != nil || got != want {
		t.Fatalf("%q %v", got, err)
	}
}

func TestCwdOf(t *testing.T) {
	for in, want := range map[string]string{
		"file:///Volumes/Data/Projects/LEDGER":    "/Volumes/Data/Projects/LEDGER",
		"file:///Users/me/My%20Project/%E6%A1%88": "/Users/me/My Project/案",
		"file:///C:/Users/me/proj":                `C:\Users\me\proj`,
		"/already/a/path":                         "/already/a/path",
		"":                                        "",
	} {
		if got := cwdOf(in); got != want {
			t.Errorf("cwdOf(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestWireRejectsWhatIsNotAMessage(t *testing.T) {
	for name, b := range map[string][]byte{
		"truncated varint":     {0x08, 0x80},
		"length past the end":  {0x0a, 0x05, 'a'},
		"group start":          {0x0b},
		"field number 0":       {0x00, 0x01},
		"fixed64 cut short":    {0x09, 1, 2, 3},
		"varint over 64 bits":  {0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01},
		"key with no value":    {0x0a},
		"huge length (no OOM)": {0x0a, 0xff, 0xff, 0xff, 0xff, 0x0f},
	} {
		if _, err := fields(b); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	// A nested path through a field that is not a message is an error; a missing field is not.
	if _, err := all(cat(ps(1, "\x0a\x09")), 1, 2); err == nil {
		t.Error("descending into a non-message: no error")
	}
	if v, ok, err := first(cat(pv(3, 1), pb(1, ps(2, "x"))), 1, 2); err != nil || !ok || string(v) != "x" {
		t.Errorf("first: %q %v %v", v, ok, err)
	}
	if _, ok, err := first(nil, 1, 2); err != nil || ok {
		t.Errorf("first on nothing: %v %v", ok, err)
	}
}
