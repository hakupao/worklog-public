// Package week is the Sunday-first week the server and web use: a week runs Sunday to Saturday and
// keeps the "YYYY-Wnn" key of the ISO week its Monday falls in (spec 2026-10-27 sunday-weeks).
package week

import (
	"fmt"
	"time"

	"github.com/hakupao/worklog/collector/internal/py/pytime"
)

// jst is Asia/Tokyo; the week is read on its calendar.
var jst = time.FixedZone("JST", 9*3600)

// Of is the week d falls in: the ISO week of d + 1, so a Sunday joins the Monday after it.
func Of(d pytime.Date) string {
	n := d.AddDays(1)
	y, w := time.Date(n.Y, n.M, n.D, 0, 0, 0, 0, time.UTC).ISOWeek()
	return fmt.Sprintf("%d-W%02d", y, w)
}

// Now is the week of t's Asia/Tokyo date.
func Now(t time.Time) string {
	j := t.In(jst)
	return Of(pytime.Date{Y: j.Year(), M: j.Month(), D: j.Day()})
}
