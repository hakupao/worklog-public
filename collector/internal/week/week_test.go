package week

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/hakupao/worklog/collector/internal/py/pytime"
)

// The shared truth table (server/test/fixtures/sunday-weeks.json): every row's date falls in its week.
func TestOfMatchesTheSharedFixture(t *testing.T) {
	raw, err := os.ReadFile("../../../server/test/fixtures/sunday-weeks.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows []struct{ Date, Week string }
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) == 0 {
		t.Fatal("no rows")
	}
	for _, r := range rows {
		d, err := pytime.ParseDate(r.Date)
		if err != nil {
			t.Fatal(err)
		}
		if got := Of(d); got != r.Week {
			t.Errorf("Of(%s) = %s, want %s", r.Date, got, r.Week)
		}
	}
}

func TestNowTurnsOverAtSundayMidnightTokyo(t *testing.T) {
	for _, c := range []struct {
		at   time.Time
		want string
	}{
		{time.Date(2026, 10, 24, 15, 0, 0, 0, time.UTC), "2026-W44"},   // Sun 10/25 00:00 JST
		{time.Date(2026, 10, 24, 14, 59, 59, 0, time.UTC), "2026-W43"}, // Sat 10/24 23:59:59 JST
	} {
		if got := Now(c.at); got != c.want {
			t.Errorf("Now(%v) = %s, want %s", c.at, got, c.want)
		}
	}
}
