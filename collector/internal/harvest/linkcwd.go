package harvest

import (
	"github.com/hakupao/worklog/collector/internal/config"
	"github.com/hakupao/worklog/collector/internal/link"
	"github.com/hakupao/worklog/collector/internal/py/pypath"
	"github.com/hakupao/worklog/collector/internal/rt"
	"github.com/hakupao/worklog/collector/internal/worktree"
)

// loadWorktrees is the worktree root cache, saved through replaceFile like every state file.
func loadWorktrees(cfg *config.Config) *worktree.Resolver {
	wt := worktree.Load(cfg.WorktreeRootsPath())
	wt.Rename = replaceFile
	return wt
}

// linkCwd is the cwd linking reads: the recorded one, or, when that is under no [projects] dir and
// inside a linked git worktree, the same path in the worktree's main checkout. The stored and sent
// cwd stays the recorded one.
func linkCwd(wt *worktree.Resolver, cwd string, cfg *config.Config, f pypath.Flavour) string {
	if link.UnderProject(cwd, cfg.Projects, f) {
		return cwd
	}
	if m, ok := wt.Resolve(cwd); ok {
		return m
	}
	return cwd
}

func saveWorktrees(wt *worktree.Resolver, env *rt.Env) {
	if err := wt.Save(); err != nil {
		env.Warnf("worklog: could not save the worktree roots (%v); a deleted worktree's sessions may lose their link.", err)
	}
}
