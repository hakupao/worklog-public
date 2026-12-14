package worktree

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func write(t *testing.T, p, s string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}

func mkdir(t *testing.T, p string) {
	t.Helper()
	if err := os.MkdirAll(p, 0o755); err != nil {
		t.Fatal(err)
	}
}

// fake lays out <tmp>/repo (main checkout) and <tmp>/elsewhere/wt (a linked worktree outside it,
// as Codex and Orca place them), by hand: what git writes, without needing git.
func fake(t *testing.T, gitdirLine string) (tmp, repo, wt string) {
	tmp, _ = filepath.EvalSymlinks(t.TempDir())
	repo = filepath.Join(tmp, "repo")
	wt = filepath.Join(tmp, "elsewhere", "wt")
	mkdir(t, filepath.Join(repo, ".git", "worktrees", "wt"))
	write(t, filepath.Join(repo, ".git", "worktrees", "wt", "commondir"), "../..\n")
	mkdir(t, filepath.Join(wt, "web", "src"))
	write(t, filepath.Join(wt, ".git"), gitdirLine)
	return
}

func TestResolveLinkedWorktreeAndSubdir(t *testing.T) {
	tmp, repo, wt := fake(t, "")
	write(t, filepath.Join(wt, ".git"), "gitdir: "+filepath.Join(repo, ".git", "worktrees", "wt")+"\n")
	r := Load(filepath.Join(tmp, "roots.json"))
	for cwd, want := range map[string]string{
		wt:                              repo,
		filepath.Join(wt, "web", "src"): filepath.Join(repo, "web", "src"),
	} {
		got, ok := r.Resolve(cwd)
		if !ok || got != want {
			t.Errorf("Resolve(%q) = %q, %v; want %q", cwd, got, ok, want)
		}
	}
}

func TestResolveRelativeAndForwardSlashGitdir(t *testing.T) {
	tmp, repo, wt := fake(t, "gitdir: ../../repo/.git/worktrees/wt")
	got, ok := Load(filepath.Join(tmp, "roots.json")).Resolve(wt)
	if !ok || got != repo {
		t.Errorf("relative gitdir: %q, %v; want %q", got, ok, repo)
	}
}

func TestResolveWithoutCommondirFallsBackToShape(t *testing.T) {
	tmp, repo, wt := fake(t, "")
	write(t, filepath.Join(wt, ".git"), "gitdir: "+filepath.Join(repo, ".git", "worktrees", "wt"))
	os.Remove(filepath.Join(repo, ".git", "worktrees", "wt", "commondir"))
	got, ok := Load(filepath.Join(tmp, "roots.json")).Resolve(wt)
	if !ok || got != repo {
		t.Errorf("no commondir: %q, %v; want %q", got, ok, repo)
	}
}

func TestResolveIgnoresPlainCheckoutSubmoduleAndNonRepo(t *testing.T) {
	tmp, _ := filepath.EvalSymlinks(t.TempDir())
	plain := filepath.Join(tmp, "plain")
	mkdir(t, filepath.Join(plain, ".git"))
	mkdir(t, filepath.Join(plain, "sub"))
	// A submodule inside a worktree-looking parent must stop at its own .git file.
	sm := filepath.Join(plain, "vendor", "lib")
	mkdir(t, filepath.Join(plain, ".git", "modules", "lib"))
	mkdir(t, sm)
	write(t, filepath.Join(sm, ".git"), "gitdir: ../../.git/modules/lib\n")
	none := filepath.Join(tmp, "none", "x")
	mkdir(t, none)
	r := Load(filepath.Join(tmp, "roots.json"))
	for _, cwd := range []string{plain, filepath.Join(plain, "sub"), sm, none, "relative/dir", "", filepath.Join(tmp, "missing")} {
		if got, ok := r.Resolve(cwd); ok {
			t.Errorf("Resolve(%q) = %q, want not a worktree", cwd, got)
		}
	}
	if err := r.Save(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(tmp, "roots.json")); !os.IsNotExist(err) {
		t.Error("Save wrote a file though nothing was learnt")
	}
}

func TestRootsSurviveTheWorktreeBeingDeleted(t *testing.T) {
	tmp, repo, wt := fake(t, "")
	write(t, filepath.Join(wt, ".git"), "gitdir: "+filepath.Join(repo, ".git", "worktrees", "wt"))
	cache := filepath.Join(tmp, "roots.json")
	r := Load(cache)
	if _, ok := r.Resolve(filepath.Join(wt, "web")); !ok {
		t.Fatal("first resolve failed")
	}
	if err := r.Save(); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(filepath.Join(tmp, "elsewhere")); err != nil {
		t.Fatal(err)
	}
	got, ok := Load(cache).Resolve(filepath.Join(wt, "web", "src"))
	if want := filepath.Join(repo, "web", "src"); !ok || got != want {
		t.Errorf("after deletion: %q, %v; want %q", got, ok, want)
	}
	// A sibling that merely shares the prefix is not inside the remembered root.
	if got, ok := Load(cache).Resolve(wt + "2"); ok {
		t.Errorf("prefix sibling resolved to %q", got)
	}
}

func TestResolveRealGitWorktree(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not on PATH")
	}
	tmp, _ := filepath.EvalSymlinks(t.TempDir())
	repo := filepath.Join(tmp, "repo")
	wt := filepath.Join(tmp, "orca", "workspaces", "repo", "feature")
	run := func(dir string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t",
			"GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	mkdir(t, repo)
	run(repo, "init", "-q")
	run(repo, "commit", "-q", "--allow-empty", "-m", "x")
	run(repo, "worktree", "add", "-q", wt)
	got, ok := Load(filepath.Join(tmp, "roots.json")).Resolve(wt)
	if !ok || got != repo {
		t.Errorf("real worktree: %q, %v; want %q", got, ok, repo)
	}
}

// Git for Windows writes `gitdir: C:/…` with forward slashes.
func TestResolveAbsoluteForwardSlashGitdir(t *testing.T) {
	tmp, repo, wt := fake(t, "")
	write(t, filepath.Join(wt, ".git"), "gitdir: "+filepath.ToSlash(filepath.Join(repo, ".git", "worktrees", "wt"))+"\r\n")
	got, ok := Load(filepath.Join(tmp, "roots.json")).Resolve(wt)
	if !ok || got != repo {
		t.Errorf("forward-slash gitdir: %q, %v; want %q", got, ok, repo)
	}
}

// A worktree placed inside another plain checkout: once deleted, the walk would stop at the outer
// repo's .git dir, so the cache must answer first.
func TestDeletedWorktreeInsidePlainCheckoutUsesCache(t *testing.T) {
	tmp, _ := filepath.EvalSymlinks(t.TempDir())
	outer := filepath.Join(tmp, "outer")
	repo := filepath.Join(tmp, "repo")
	wt := filepath.Join(outer, "tmp-wt")
	mkdir(t, filepath.Join(outer, ".git"))
	mkdir(t, filepath.Join(repo, ".git", "worktrees", "tmp-wt"))
	write(t, filepath.Join(repo, ".git", "worktrees", "tmp-wt", "commondir"), "../..")
	write(t, filepath.Join(wt, ".git"), "gitdir: "+filepath.Join(repo, ".git", "worktrees", "tmp-wt"))
	cache := filepath.Join(tmp, "roots.json")
	r := Load(cache)
	if got, ok := r.Resolve(wt); !ok || got != repo {
		t.Fatalf("live: %q, %v", got, ok)
	}
	if err := r.Save(); err != nil {
		t.Fatal(err)
	}
	os.RemoveAll(wt)
	if got, ok := Load(cache).Resolve(wt); !ok || got != repo {
		t.Errorf("deleted: %q, %v; want %q", got, ok, repo)
	}
}

func TestRelearningTheSameRootDoesNotRewrite(t *testing.T) {
	tmp, repo, wt := fake(t, "")
	write(t, filepath.Join(wt, ".git"), "gitdir: "+filepath.Join(repo, ".git", "worktrees", "wt"))
	cache := filepath.Join(tmp, "roots.json")
	r := Load(cache)
	r.Resolve(wt)
	if err := r.Save(); err != nil {
		t.Fatal(err)
	}
	r2 := Load(cache)
	calls := 0
	r2.Rename = func(a, b string) error { calls++; return os.Rename(a, b) }
	r2.Resolve(wt)
	if err := r2.Save(); err != nil || calls != 0 {
		t.Errorf("re-learn rewrote the cache (%d renames, %v)", calls, err)
	}
}
