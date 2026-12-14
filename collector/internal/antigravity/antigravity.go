// Package antigravity reads the sessions of the Google Antigravity CLI (agy): one SQLite database per
// conversation under ~/.gemini/antigravity-cli/conversations, its steps stored as protobuf blobs whose
// field paths were reverse-engineered (docs/projects/2026-12-01-antigravity/PLAN.md §2).
//
// Unlike internal/claudecode and internal/codex there was never a Python original, so nothing here
// follows a Python parser's quirks; the shape (IterSessions, IterSessionsFiltered, Filter, subagent
// folding) mirrors internal/codex so harvest can treat the three agents alike.
//
// Reading never creates or changes a file next to the user's (PLAN D3). SQLite cannot promise that for
// a WAL database it opens in place: plain mode=ro on a closed one creates empty -wal and -shm files,
// on one with a -wal but no -shm it creates the -shm, on a left-behind empty -wal and -shm it rewrites
// the -shm, and a conversation closing between a check and the open turns any of these into a new
// file. So a database is only ever opened in place as immutable=1, which touches nothing, and only
// when its -wal is missing or empty (then the database holds everything). With a non-empty -wal the
// conversation is open in Antigravity and its newest steps are only in the -wal: the .db and -wal are
// copied into a temporary directory and the copy is opened normally (WAL recovery happens there); a
// copy whose source changed while it was taken is torn, and is warned about and retried next run.
// Every database's reads run in one read transaction.
//
// The format is not ours and changes with Antigravity's updates. A conversation that cannot be opened
// or decoded (a missing table, a truncated blob) is warned about once and skipped (PLAN D6); it is not
// reported to Filter.Empty, so the tiered index does not remember it as empty and a fixed parser picks
// it up without waiting for its mtime to move. The other conversations and agents are unaffected.
package antigravity

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"modernc.org/sqlite" // the pure-Go "sqlite" driver (PLAN D2)

	"github.com/hakupao/worklog/collector/internal/logparse"
	"github.com/hakupao/worklog/collector/internal/model"
	"github.com/hakupao/worklog/collector/internal/py/pytime"
	"github.com/hakupao/worklog/collector/internal/rt"
	"github.com/hakupao/worklog/collector/internal/session"
	"github.com/hakupao/worklog/collector/internal/tokens"
)

const agentName = "antigravity"

// Step types (steps.step_type).
const (
	stepUser  = 14  // the user's input, text at step_payload 19.2
	stepModel = 15  // a model response: visible text at 20.1, tool calls at 20.7
	stepAgent = 101 // a message between agents; a subagent conversation starts with one
)

// writeTools are the file-writing tools seen in real conversations, with the argument naming the
// file. Other tools (read_file, run_command, …) write nothing the session can be credited with.
var writeTools = map[string]string{"write_file": "Path", "edit_file": "Path"}

// DefaultRoot is ~/.gemini/antigravity-cli/conversations.
func DefaultRoot(home string) string {
	return filepath.Join(home, ".gemini", "antigravity-cli", "conversations")
}

// Filter lets a caller decide, from a session's combined mtime alone, whether its database is parsed
// at all. Every mtime it is given is the value RawSession.Mtime would carry. A zero Filter is
// IterSessions.
type Filter struct {
	Keep  func(path string, mtime float64) bool           // nil = keep all
	Empty func(path string, mtime float64)                // a kept database that yielded no session (nil = ignore)
	Skip  func(path string, mtime float64, metaID string) // a database Keep rejected, with its session id
}

// IterSessions yields the session of every main conversation under root, in file-name order. With
// since (epoch seconds), a session whose combined mtime is older is skipped before it is parsed.
//
// A subagent conversation is never a session of its own: its tokens are the subagent usage of the main
// conversation at the top of its parent chain (a subagent's subagent climbs to it), and its mtime
// counts as that session's. One whose chain does not reach a main conversation (a parent database
// gone, a cycle) is warned about and dropped. A main conversation one of whose subagents cannot be
// read for a passing reason (a torn copy, a lock) is skipped for this run, so it is retried whole
// rather than recorded without those tokens; one whose subagent does not decode goes without them.
func IterSessions(root string, since *float64, env *rt.Env, yield func(*session.RawSession)) {
	IterSessionsFiltered(root, since, Filter{}, env, yield)
}

// conv is what IterSessionsFiltered learns of a database before deciding to parse it.
//
// The session id is the file name's uuid. Trajectory field 6 equals it in a main conversation but
// holds the parent's id in a subagent's, so it is read only to find a parent; the file name is also
// the one id two databases in the directory can never share.
type conv struct {
	path, id string // id: the file name's uuid, the session id
	parent   string // a subagent's parent conversation id; "" for a main conversation
	child    bool
	mtime    float64
}

// IterSessionsFiltered is IterSessions with f applied after the subagents' mtimes are folded in and
// the since check, just before the conversation is parsed. Every database is opened once beforehand
// to learn whether it is a subagent's (its first step and metadata only).
func IterSessionsFiltered(root string, since *float64, f Filter, env *rt.Env, yield func(*session.RawSession)) {
	w := logparse.NewWarner(env)
	entries, err := os.ReadDir(root)
	if err != nil {
		return // no Antigravity on this machine
	}
	var mains, subagents []*conv
	// The oldest mtime among databases whose head failed for a passing reason (see heldBack below).
	heldFrom, held := 0.0, false
	for _, e := range entries { // ReadDir sorts by name
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".db") {
			continue
		}
		c := &conv{path: filepath.Join(root, name), id: strings.TrimSuffix(name, ".db")}
		if c.mtime, err = mtime(c.path); err != nil {
			w.Unreadable(c.path, err.Error())
			continue
		}
		if err := readHead(c); err != nil {
			w.Unreadable(c.path, err.Error())
			if transient(err) && (!held || c.mtime < heldFrom) {
				heldFrom, held = c.mtime, true
			}
			continue
		}
		if c.child {
			subagents = append(subagents, c)
		} else {
			mains = append(mains, c)
		}
	}
	children := foldSubagents(mains, subagents, w)

	for _, c := range mains {
		subs := children[c.id]
		m := c.mtime
		for _, s := range subs {
			m = max(m, s.mtime)
		}
		if since != nil && m < *since {
			continue
		}
		// heldBack: a database whose head could not be read this run may be this conversation's
		// subagent. Yielded now, the session would be bookmarked at m without it; if that database's
		// mtime is ≤ m, adding it next run leaves the combined mtime at m and the stat-first gate would
		// never parse the session again. So such a session waits (no Empty). One whose m is older than
		// every failed database is safe: next run its combined mtime moves if one of them is its own.
		if held && m >= heldFrom {
			w.Once(c.path, "antigravity-held", "worklog: skipped %s this run: another conversation could not be read yet, and may be its subagent", c.path)
			continue
		}
		if f.Keep != nil && !f.Keep(c.path, m) {
			if f.Skip != nil {
				f.Skip(c.path, m, c.id)
			}
			continue
		}
		s, err := readSession(c, env)
		if err != nil {
			w.Unreadable(c.path, err.Error())
			continue
		}
		if s == nil {
			if f.Empty != nil {
				f.Empty(c.path, m)
			}
			continue
		}
		failed := false
		for _, sub := range subs {
			su, err := readUsage(sub.path)
			if err != nil {
				// A passing failure holds the session back to be read whole next run; a subagent that
				// does not decode never will, so the session goes without its tokens.
				w.Unreadable(sub.path, err.Error())
				failed = failed || transient(err)
				continue
			}
			if su != nil {
				if s.Tokens == nil {
					s.Tokens = tokens.NewTally()
				}
				s.Tokens.AddSubagent(su)
			}
		}
		if failed {
			w.Once(c.path, "antigravity-subagent", "worklog: skipped %s this run: a subagent conversation of it could not be read", c.path)
			continue
		}
		s.Mtime = m
		yield(s)
	}
}

// foldSubagents maps each main conversation's id to the subagent conversations under it, at any
// depth, in file-name order. A subagent whose parent chain does not reach a main conversation is
// warned about and left out.
func foldSubagents(mains, subagents []*conv, w *logparse.Warner) map[string][]*conv {
	isMain := map[string]bool{}
	for _, c := range mains {
		isMain[c.id] = true
	}
	byID := map[string]*conv{}
	for _, c := range subagents {
		byID[c.id] = c
	}
	out := map[string][]*conv{}
	for _, c := range subagents {
		p, seen := c.parent, map[string]bool{c.id: true}
		for p != "" && !isMain[p] && byID[p] != nil && !seen[p] {
			seen[p] = true
			p = byID[p].parent
		}
		if !isMain[p] {
			w.Once(c.path, "antigravity-orphan", "worklog: dropped subagent conversation %s: its parent %q is not a conversation in this directory", c.path, c.parent)
			continue
		}
		out[p] = append(out[p], c)
	}
	return out
}

// mtime is the conversation's own mtime: its database's, or its -wal's when that is newer (an open
// conversation writes to the -wal only).
func mtime(path string) (float64, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return 0, err
	}
	m := pytime.MtimeFloat(fi)
	if wi, err := os.Stat(path + "-wal"); err == nil {
		m = max(m, pytime.MtimeFloat(wi))
	}
	return m, nil
}

// ---- SQLite ------------------------------------------------------------------------------------

// fileURI is path as an SQLite URI filename: absolute, percent-encoded, file:///C:/… on Windows.
func fileURI(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	p := filepath.ToSlash(abs)
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	return (&url.URL{Scheme: "file", Path: p}).String(), nil
}

// querier is what the reads need of a transaction.
type querier interface {
	Query(query string, args ...any) (*sql.Rows, error)
	QueryRow(query string, args ...any) *sql.Row
}

// reader is one database open for reading, in one read transaction.
type reader struct {
	*sql.Tx
	db  *sql.DB
	tmp string // the directory holding a copy, removed by close; "" when opened in place
}

func (r *reader) close() {
	r.Rollback()
	r.db.Close()
	if r.tmp != "" {
		os.RemoveAll(r.tmp)
	}
}

// copied, when set, runs between taking a copy and checking its source (a test seam).
var copied func(path string)

// errTorn is a copy whose source changed while it was taken.
var errTorn = errors.New("the conversation changed while it was being copied; it is read again next run")

// passing marks a failure that says nothing about the database's content (a file system error, a
// torn copy), unlike a database that does not decode.
type passing struct{ error }

func (p passing) Unwrap() error { return p.error }

// transient reports whether err may well not happen next run: a passing failure, or SQLite busy,
// locked or unable to open the file (a conversation removed or held at that moment).
func transient(err error) bool {
	var p passing
	if errors.As(err, &p) {
		return true
	}
	var se *sqlite.Error
	if errors.As(err, &se) {
		switch se.Code() & 0xff { // the primary result code
		case 5, 6, 14: // SQLITE_BUSY, SQLITE_LOCKED, SQLITE_CANTOPEN
			return true
		}
	}
	return false
}

// open opens the database for reading without creating or changing a file next to it (see the package
// comment): in place and immutable when its -wal is missing or empty, else a copy of the .db and -wal.
func open(path string) (*reader, error) {
	src, q, tmp := path, "mode=ro&immutable=1", ""
	if wal, err := os.Stat(path + "-wal"); err == nil && wal.Size() > 0 {
		var err error
		if tmp, err = os.MkdirTemp("", "wl-antigravity-"); err != nil {
			return nil, passing{err}
		}
		src, q = filepath.Join(tmp, filepath.Base(path)), "_pragma=busy_timeout(2000)"
		if err := copyConversation(path, src); err != nil {
			os.RemoveAll(tmp)
			return nil, passing{err}
		}
	}
	r, err := openTx(src, q)
	if err != nil {
		if tmp != "" {
			os.RemoveAll(tmp)
		}
		return nil, err
	}
	r.tmp = tmp
	return r, nil
}

func openTx(path, query string) (*reader, error) {
	uri, err := fileURI(path)
	if err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", uri+"?"+query)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	tx, err := db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		db.Close()
		return nil, err
	}
	return &reader{Tx: tx, db: db}, nil
}

// copyConversation copies path and its -wal to to and to-wal; errTorn when either source's size or
// mtime moved meanwhile (or the -wal went away, the conversation closing).
func copyConversation(path, to string) error {
	before, err := stamps(path)
	if err != nil {
		return err
	}
	for _, suffix := range []string{"", "-wal"} {
		if err := copyFile(path+suffix, to+suffix); err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return errTorn
			}
			return err
		}
	}
	if copied != nil {
		copied(path)
	}
	after, err := stamps(path)
	if err != nil || after != before {
		return errTorn
	}
	return nil
}

// stamps is the size and mtime of path and its -wal.
func stamps(path string) ([4]int64, error) {
	var out [4]int64
	for i, suffix := range []string{"", "-wal"} {
		fi, err := os.Stat(path + suffix)
		if err != nil {
			return out, errTorn
		}
		out[2*i], out[2*i+1] = fi.Size(), fi.ModTime().UnixNano()
	}
	return out, nil
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(to)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// trajectory is the main trajectory_metadata_blob row; nil when there is none.
func trajectory(db querier) ([]byte, error) {
	var b []byte
	err := db.QueryRow(`SELECT data FROM trajectory_metadata_blob WHERE id = 'main'`).Scan(&b)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return b, err
}

// str is the string at path in b; "" when there is none.
func str(b []byte, path ...int) (string, error) {
	v, _, err := first(b, path...)
	return string(v), err
}

// readHead finds whether c is a subagent's conversation: one whose first step is an agent message and
// that has no user step. Its parent is named at 114.4.3 of that first step, else at trajectory field 6.
func readHead(c *conv) error {
	db, err := open(c.path)
	if err != nil {
		return err
	}
	defer db.close()
	traj, err := trajectory(db)
	if err != nil {
		return err
	}
	field6, err := str(traj, 6)
	if err != nil {
		return err
	}
	var typ int
	var payload []byte
	err = db.QueryRow(`SELECT step_type, step_payload FROM steps ORDER BY idx LIMIT 1`).Scan(&typ, &payload)
	if err == sql.ErrNoRows {
		typ, err = 0, nil
	}
	if err != nil {
		return err
	}
	if typ == stepAgent {
		var hasUser bool
		if err := db.QueryRow(`SELECT EXISTS (SELECT 1 FROM steps WHERE step_type = ?)`, stepUser).Scan(&hasUser); err != nil {
			return err
		}
		c.child = !hasUser
	}
	if c.child {
		if c.parent, err = str(payload, 114, 4, 3); err != nil {
			return err
		}
		// A main conversation's own agent messages name "<id>/task-<n>"; keep the conversation id.
		c.parent, _, _ = strings.Cut(c.parent, "/")
		if c.parent == "" && field6 != c.id {
			c.parent = field6
		}
	}
	return nil
}

// models is gen_metadata's model enum → name map (1.4.1 → 1.19).
func models(db querier) (map[uint64]string, error) {
	rows, err := db.Query(`SELECT data FROM gen_metadata`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[uint64]string{}
	for rows.Next() {
		var d []byte
		if err := rows.Scan(&d); err != nil {
			return nil, err
		}
		name, err := str(d, 1, 19)
		if err != nil {
			return nil, err
		}
		u, ok, err := first(d, 1, 4)
		if err != nil {
			return nil, err
		}
		if name == "" || !ok {
			continue
		}
		vs, err := varints(u)
		if err != nil {
			return nil, err
		}
		out[vs[1]] = name
	}
	return out, rows.Err()
}

// usage adds the model usage in a step's metadata (field 9) to t, under the model's name. found
// reports whether there was any.
func usage(t *tokens.Tally, metadata []byte, names map[uint64]string) (found bool, err error) {
	u, ok, err := first(metadata, 9)
	if err != nil || !ok {
		return false, err
	}
	vs, err := varints(u)
	if err != nil {
		return false, err
	}
	for _, k := range []int{2, 3, 5, 9} {
		if vs[k] > math.MaxInt64 {
			return false, fmt.Errorf("a token count of %d", vs[k])
		}
	}
	name, known := names[vs[1]]
	if !known {
		name = "antigravity-model-" + strconv.FormatUint(vs[1], 10)
	}
	// 2 uncached input, 3 output (thinking included), 5 cache read, 9 thinking.
	t.Add(name, tokens.Usage{int64(vs[2]), int64(vs[3]), int64(vs[5]), 0, 0, int64(vs[9])}, false)
	return true, nil
}

// timestamp is the step's creation time (metadata field 1: {1: seconds, 2: nanos}), UTC, cut to µs;
// none when the seconds are missing or 0 (not a time a conversation was had).
func timestamp(metadata []byte) (pytime.Instant, bool, error) {
	b, ok, err := first(metadata, 1)
	if err != nil || !ok {
		return pytime.Instant{}, false, err
	}
	vs, err := varints(b)
	if err != nil {
		return pytime.Instant{}, false, err
	}
	if vs[1] == 0 || vs[1] > math.MaxInt64 || vs[2] >= 1e9 {
		return pytime.Instant{}, false, nil
	}
	t := time.Unix(int64(vs[1]), int64(vs[2])).UTC().Truncate(time.Microsecond)
	return pytime.Instant{T: t, Aware: true}, true, nil
}

// cwdOf decodes the workspace URL (file:///…, percent-encoded) into a path; anything else is kept.
func cwdOf(raw string) string {
	if !strings.HasPrefix(raw, "file://") {
		return raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	p := u.Path
	if len(p) >= 3 && p[0] == '/' && p[2] == ':' && (p[1]|0x20 >= 'a' && p[1]|0x20 <= 'z') {
		p = strings.ReplaceAll(p[1:], "/", `\`) // file:///C:/x → C:\x
	}
	return p
}

// readUsage is a subagent conversation's token usage; nil when it recorded none.
func readUsage(path string) (*tokens.Tally, error) {
	db, err := open(path)
	if err != nil {
		return nil, err
	}
	defer db.close()
	names, err := models(db)
	if err != nil {
		return nil, err
	}
	rows, err := db.Query(`SELECT metadata FROM steps ORDER BY idx`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	t, seen := tokens.NewTally(), false
	for rows.Next() {
		var md []byte
		if err := rows.Scan(&md); err != nil {
			return nil, err
		}
		found, err := usage(t, md, names)
		if err != nil {
			return nil, err
		}
		seen = seen || found
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if !seen {
		return nil, nil
	}
	return t, nil
}

// readSession parses a main conversation; nil when it holds no user or assistant text. Tokens are its
// own (IterSessionsFiltered adds its subagents').
func readSession(c *conv, env *rt.Env) (*session.RawSession, error) {
	db, err := open(c.path)
	if err != nil {
		return nil, err
	}
	defer db.close()
	traj, err := trajectory(db)
	if err != nil {
		return nil, err
	}
	rawCwd, err := str(traj, 1, 1)
	if err != nil {
		return nil, err
	}
	cwd := cwdOf(rawCwd)
	names, err := models(db)
	if err != nil {
		return nil, err
	}
	// Tool results (type 132) make up most of a database; their payloads are never read.
	rows, err := db.Query(`SELECT step_type, metadata,
		CASE WHEN step_type IN (?, ?) THEN step_payload END FROM steps ORDER BY idx`, stepUser, stepModel)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	t, seen := tokens.NewTally(), false
	messages := []session.Message{}
	var written []string
	for rows.Next() {
		var typ int
		var md, payload []byte
		if err := rows.Scan(&typ, &md, &payload); err != nil {
			return nil, err
		}
		found, err := usage(t, md, names)
		if err != nil {
			return nil, err
		}
		seen = seen || found
		var role, text string
		switch typ {
		case stepUser:
			role = "user"
			if text, err = str(payload, 19, 2); err != nil {
				return nil, err
			}
		case stepModel:
			role = "assistant"
			if text, err = str(payload, 20, 1); err != nil {
				return nil, err
			}
			calls, err := all(payload, 20, 7)
			if err != nil {
				return nil, err
			}
			for _, call := range calls {
				p, err := writtenPath(call)
				if err != nil {
					return nil, err
				}
				if p != "" {
					written = append(written, p)
				}
			}
		default:
			continue
		}
		if strings.TrimSpace(text) == "" {
			continue
		}
		ts, ok, err := timestamp(md)
		if err != nil {
			return nil, err
		}
		if !ok {
			continue
		}
		messages = append(messages, session.Message{Role: role, Text: text, TS: ts})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(messages) == 0 {
		return nil, nil
	}
	s := &session.RawSession{
		Agent:        agentName,
		SessionID:    c.id,
		Cwd:          cwd,
		Messages:     messages,
		Path:         c.path,
		Mtime:        c.mtime,
		FilesWritten: session.CleanPaths(written, cwd, env.Home),
		Artifacts:    []model.Artifact{}, // Antigravity has no Artifact tool
	}
	if seen {
		s.Tokens = t
	}
	return s, nil
}

// writtenPath is the file a tool call (20.7: 2 name, 3 JSON arguments) writes; "" for any other call.
// Arguments that are not JSON name no file.
func writtenPath(call []byte) (string, error) {
	name, err := str(call, 2)
	if err != nil {
		return "", err
	}
	key, ok := writeTools[name]
	if !ok {
		return "", nil
	}
	args, err := str(call, 3)
	if err != nil {
		return "", err
	}
	var m map[string]any
	if json.Unmarshal([]byte(args), &m) != nil {
		return "", nil
	}
	p, _ := m[key].(string)
	return p, nil
}
