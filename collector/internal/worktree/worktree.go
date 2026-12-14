// Package worktree maps a cwd inside a linked git worktree (Claude Code's .claude/worktrees, Codex's
// ~/.codex/worktrees, Orca's ~/orca/workspaces, plain `git worktree add`) to the same path inside
// the repository's main checkout, so linking can find the [projects] dir the worktree belongs to.
//
// Git marks a linked worktree with a .git FILE holding `gitdir: <main>/.git/worktrees/<name>`; that
// dir's `commondir` names the main .git. Worktrees are deleted after merge while their sessions are
// still re-harvested, so every root found on disk is remembered in <Home>/worktree_roots.json and
// used when the directory is gone.
package worktree

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Resolver resolves on the host's own paths (cwds recorded on another OS never exist here).
type Resolver struct {
	// Rename replaces the cache file; harvest passes its Defender-retrying replaceFile.
	Rename func(tmp, path string) error
	path   string
	roots  map[string]string // worktree root -> main checkout root
	dirty  bool
	seen   map[string]probed // per-run memo of probeDisk
}

type probed struct {
	main string
	stop bool
}

// Load reads path; a missing or unreadable file is an empty cache.
func Load(path string) *Resolver {
	r := &Resolver{path: path, roots: map[string]string{}, seen: map[string]probed{}}
	if b, err := os.ReadFile(path); err == nil {
		var m map[string]string
		if json.Unmarshal(b, &m) == nil {
			for k, v := range m {
				if k != "" && v != "" {
					r.roots[k] = v
				}
			}
		}
	}
	return r
}

// Save writes the cache when this run learnt a root. Nothing to write is not an error.
func (r *Resolver) Save() error {
	if r == nil || !r.dirty {
		return nil
	}
	b, err := json.MarshalIndent(r.roots, "", "  ")
	if err != nil {
		return err
	}
	tmp := r.path + ".tmp"
	if err := os.WriteFile(tmp, append(b, '\n'), 0o644); err != nil {
		return err
	}
	rename := r.Rename
	if rename == nil {
		rename = os.Rename
	}
	if err := rename(tmp, r.path); err != nil {
		os.Remove(tmp)
		return err
	}
	r.dirty = false
	return nil
}

// Resolve returns cwd re-rooted at the main checkout, or false when cwd is not inside a linked
// worktree (a plain checkout, a submodule, a non-repo dir, a relative or foreign path).
func (r *Resolver) Resolve(cwd string) (string, bool) {
	if r == nil || cwd == "" || !filepath.IsAbs(cwd) {
		return "", false
	}
	cwd = filepath.Clean(cwd)
	// A deleted worktree is answered from the cache: walking up would stop at whatever plain
	// checkout happens to hold the old path (a repo-local worktree dir, a dotfiles home).
	if _, err := os.Stat(cwd); err != nil {
		return r.cached(cwd)
	}
	for d := cwd; ; {
		main, stop := r.probe(d)
		if main != "" {
			if r.roots[d] != main {
				r.roots[d] = main
				r.dirty = true
			}
			return rebase(cwd, d, main)
		}
		if stop {
			return "", false
		}
		parent := filepath.Dir(d)
		if parent == d {
			return "", false
		}
		d = parent
	}
}

// probe looks at d/.git: a worktree's main root, or stop=true for a plain checkout or submodule
// (the repo boundary: an outer repo's worktree status never applies to it).
func (r *Resolver) probe(d string) (main string, stop bool) {
	p, ok := r.seen[d]
	if !ok {
		p.main, p.stop = probeDisk(d)
		r.seen[d] = p
	}
	return p.main, p.stop
}

func probeDisk(d string) (main string, stop bool) {
	dotgit := filepath.Join(d, ".git")
	fi, err := os.Stat(dotgit)
	if err != nil {
		return "", false
	}
	if fi.IsDir() {
		return "", true
	}
	b, err := os.ReadFile(dotgit)
	if err != nil {
		return "", true
	}
	line := strings.TrimSpace(strings.SplitN(string(b), "\n", 2)[0])
	gitdir, ok := strings.CutPrefix(line, "gitdir:")
	if !ok {
		return "", true
	}
	gitdir = filepath.FromSlash(strings.TrimSpace(gitdir))
	if !filepath.IsAbs(gitdir) && strings.HasPrefix(gitdir, string(filepath.Separator)) {
		return "", true // rooted but driveless on Windows (WSL git): not a path this host can read
	}
	if !filepath.IsAbs(gitdir) {
		gitdir = filepath.Join(d, gitdir)
	}
	gitdir = filepath.Clean(gitdir)
	// A submodule's gitdir has no commondir; a linked worktree's names the shared .git.
	c, err := os.ReadFile(filepath.Join(gitdir, "commondir"))
	if err != nil {
		return mainFromName(gitdir), true
	}
	common := filepath.FromSlash(strings.TrimSpace(string(c)))
	if !filepath.IsAbs(common) {
		common = filepath.Join(gitdir, common)
	}
	common = filepath.Clean(common)
	if !strings.EqualFold(filepath.Base(common), ".git") {
		return "", true // a bare repository has no main checkout
	}
	return filepath.Dir(common), true
}

// mainFromName reads <main>/.git/worktrees/<name> by its shape when commondir is unreadable.
func mainFromName(gitdir string) string {
	wt := filepath.Dir(gitdir)
	dotgit := filepath.Dir(wt)
	if strings.EqualFold(filepath.Base(wt), "worktrees") && strings.EqualFold(filepath.Base(dotgit), ".git") {
		return filepath.Dir(dotgit)
	}
	return ""
}

// cached answers from roots learnt on earlier runs: the deepest remembered worktree root holding cwd.
func (r *Resolver) cached(cwd string) (string, bool) {
	keys := make([]string, 0, len(r.roots))
	for k := range r.roots {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return len(keys[i]) > len(keys[j]) })
	for _, root := range keys {
		if under(cwd, root) {
			return rebase(cwd, root, r.roots[root])
		}
	}
	return "", false
}

func under(p, root string) bool {
	rel, err := filepath.Rel(root, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

func rebase(cwd, root, main string) (string, bool) {
	rel, err := filepath.Rel(root, cwd)
	if err != nil {
		return "", false
	}
	return filepath.Join(main, rel), true
}
