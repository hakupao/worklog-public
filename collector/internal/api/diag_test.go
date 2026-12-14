package api

import (
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/hakupao/worklog/collector/internal/py/pyjson"
)

func diagFixture(t *testing.T, responder func(http.ResponseWriter, *http.Request)) *fixture {
	return newFixture(t, responder, func(cc *ClientConfig) { cc.Machine = "mac" })
}

func TestReportDiagSendsTheEvent(t *testing.T) {
	f := diagFixture(t, reply(200, `{"id":"E7K2Z"}`))
	f.c.ReportDiag("harvest", "ingest", "rejected=1", 1234, map[string]int{"rejected": 1, "fallback": 2})
	q := f.rec.all()[0]
	if q.Method != "POST" || q.Path != "/api/diag/collector" || q.Header.Get("Authorization") != "Bearer tok" {
		t.Fatalf("request %+v", q)
	}
	want := `{"machine":"mac","job":"harvest","phase":"ingest","error":"rejected=1","ms":1234,"counts":{"fallback":2,"rejected":1},"version":"1.2.3"}`
	if string(q.Body) != want {
		t.Fatalf("body %s", q.Body)
	}
}

func TestReportDiagLeavesOutWhatItDoesNotHave(t *testing.T) {
	f := diagFixture(t, reply(200, `{}`))
	f.c.ReportDiag("review", "", "", 0, nil)
	want := `{"machine":"mac","job":"review","ms":0,"version":"1.2.3"}`
	if got := string(f.rec.all()[0].Body); got != want {
		t.Fatalf("body %s", got)
	}
}

func TestReportDiagRemovesTheHomeDirectory(t *testing.T) {
	for _, c := range []struct{ goos, home, in, want string }{
		{"darwin", "/Users/alice", "open /Users/alice/x.txt: denied", "open ~/x.txt: denied"},
		{"darwin", "/Users/alice", "a /Users/alice b", "a ~ b"},
		{"darwin", "/Users/al", "/Users/alice/x", "/Users/alice/x"}, // someone else's: the server's scrub handles it
		{"windows", `C:\Users\Al Bo`, `open c:\users\al bo\x.txt and C:/Users/Al Bo/y`, `open ~\x.txt and ~/y`},
	} {
		f := diagFixture(t, reply(200, `{}`))
		f.c.env.Home, f.c.env.GOOS = c.home, c.goos
		f.c.ReportDiag("harvest", "", c.in, 0, nil)
		v, _ := pyjson.Decode(f.rec.all()[0].Body)
		if got, _ := v.(*pyjson.Object).Get("error"); got != c.want {
			t.Errorf("%q: got %q, want %q", c.in, got, c.want)
		}
	}
}

func TestReportDiagCapsTheErrorText(t *testing.T) {
	f := diagFixture(t, reply(200, `{}`))
	f.c.ReportDiag("harvest", "", strings.Repeat("字", 5000), 0, nil)
	v, _ := pyjson.Decode(f.rec.all()[0].Body)
	got, _ := v.(*pyjson.Object).Get("error")
	if n := len([]rune(got.(string))); n != 2000 {
		t.Fatalf("%d runes", n)
	}
}

func TestReportDiagNeverOpensTheBreakerOrParks(t *testing.T) {
	for name, responder := range map[string]func(http.ResponseWriter, *http.Request){
		"dropped": boom, "404": replyType(404, "text/plain", "no"), "500": reply(500, `{}`), "400": reply(400, `{}`),
	} {
		f := diagFixture(t, responder)
		f.c.ReportDiag("harvest", "", "x", 0, nil)
		if f.c.isOffline() {
			t.Errorf("%s: breaker open", name)
		}
		if _, err := os.Stat(f.outbox()); !os.IsNotExist(err) {
			t.Errorf("%s: outbox touched", name)
		}
	}
}

func TestReportDiagSendsNothingOnceTheBreakerIsOpen(t *testing.T) {
	f := diagFixture(t, reply(200, `{}`))
	f.c.trip()
	f.c.ReportDiag("harvest", "", "x", 0, nil)
	if f.rec.n() != 0 {
		t.Fatalf("requests %d", f.rec.n())
	}
}

func TestReportDiagGivesUpOnASilentServerQuickly(t *testing.T) {
	release := make(chan struct{})
	f := diagFixture(t, func(w http.ResponseWriter, r *http.Request) { <-release })
	defer close(release)
	f.c.diagWait = 100 * time.Millisecond
	start := time.Now()
	f.c.ReportDiag("harvest", "", "x", 0, nil)
	if took := time.Since(start); took > 2*time.Second {
		t.Fatalf("took %v", took)
	}
	if f.c.isOffline() {
		t.Fatal("breaker open")
	}
}

func TestDiagEventsAndSummaryReturnTheBody(t *testing.T) {
	f := diagFixture(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"path":"`+r.URL.Path+`"}`)
	})
	o, err := f.c.DiagEvents(url.Values{"id": {"E7K2Z"}, "name": {"GET /x"}})
	if err != nil {
		t.Fatal(err)
	}
	if p, _ := o.Get("path"); p != "/api/diag/events" {
		t.Fatalf("%v", p)
	}
	if got := f.rec.all()[0].RawQuery; got != "id=E7K2Z&name=GET+%2Fx" {
		t.Fatalf("query %q", got)
	}
	if _, err := f.c.DiagSummary("7d"); err != nil {
		t.Fatal(err)
	}
	if got := f.rec.all()[1]; got.Path != "/api/diag/summary" || got.RawQuery != "since=7d" {
		t.Fatalf("%+v", got)
	}
	if _, err := f.c.DiagSummary(""); err != nil {
		t.Fatal(err)
	}
	if got := f.rec.all()[2]; got.RawQuery != "" {
		t.Fatalf("%+v", got)
	}
}

func TestDiagReadsTellTheFailuresApart(t *testing.T) {
	for _, c := range []struct {
		responder func(http.ResponseWriter, *http.Request)
		want      string
	}{
		{replyType(404, "text/plain", "no"), "deployed"},
		{reply(401, `{}`), "401"},
		{reply(403, `{}`), "credentials"},
		{reply(400, `{"error":"invalid time"}`), "invalid time"},
		{reply(500, `{}`), "500"},
		{replyType(200, "text/html", "<html>"), "JSON"},
		{reply(200, `[1]`), "JSON"},
		{boom, "reach"},
	} {
		f := diagFixture(t, c.responder)
		if _, err := f.c.DiagSummary(""); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("want %q, got %v", c.want, err)
		}
	}
}
