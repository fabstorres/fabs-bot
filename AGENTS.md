# Fabs Bot: rules for agents

## When usage is about to run out

A pull request must not miss its review because the usage ran out. Do this when a pull request still needs its review, and the Claude or Codex usage is at 95% or more, or a limit error stops the review:

1. **Open an issue** titled `Review needed: #<PR number> <PR title>`. Keep one per pull request: if it's already open, update it.
2. **Say what's left.** Include the commit to review, what was already checked, any findings not fixed yet, and when the limit resets.
3. **Tell the user**, with a link to the issue.
4. **Don't merge the pull request or call it ready** while the issue is open.

When there is usage again, look for open `Review needed` issues first. Do the review, post it on the pull request, then close the issue.
