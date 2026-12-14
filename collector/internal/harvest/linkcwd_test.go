package harvest

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/hakupao/worklog/collector/internal/config"
	"github.com/hakupao/worklog/collector/internal/py/pypath"
	"github.com/hakupao/worklog/collector/internal/worktree"
)

func TestLinkCwd(t *testing.T) {
	tmp, _ := filepath.EvalSymlinks(t.TempDir())
	repo := filepath.Join(tmp, "repo")
	wt := filepath.Join(tmp, "orca", "workspaces", "repo", "feat")
	inRepoWT := filepath.Join(repo, ".claude", "worktrees", "x")
	for _, d := range []string{filepath.Join(repo, ".git", "worktrees", "feat"), filepath.Join(repo, ".git", "worktrees", "x"), filepath.Join(wt, "web"), inRepoWT} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for name, dir := range map[string]string{"feat": wt, "x": inRepoWT} {
		os.WriteFile(filepath.Join(repo, ".git", "worktrees", name, "commondir"), []byte("../.."), 0o644)
		os.WriteFile(filepath.Join(dir, ".git"), []byte("gitdir: "+filepath.Join(repo, ".git", "worktrees", name)), 0o644)
	}
	cfg := &config.Config{Home: tmp, Projects: []config.Project{{Dir: repo, Name: "P"}}}
	f := pypath.HostFlavour(runtime.GOOS)
	r := worktree.Load(cfg.WorktreeRootsPath())
	for cwd, want := range map[string]string{
		filepath.Join(wt, "web"):        filepath.Join(repo, "web"), // outside every project: re-rooted
		inRepoWT:                        inRepoWT,                   // already under P: untouched
		filepath.Join(tmp, "elsewhere"): filepath.Join(tmp, "elsewhere"),
	} {
		if got := linkCwd(r, cwd, cfg, f); got != want {
			t.Errorf("linkCwd(%q) = %q, want %q", cwd, got, want)
		}
	}
}
