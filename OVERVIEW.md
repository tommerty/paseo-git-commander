# Git Commander

Git Commander adds a Git button to the header of every Git workspace. The button shows the branch, commits to pull (`↓`), commits to push (`↑`) and a dot for uncommitted changes. Pressing it opens a dropdown with Fetch, Pull, Push and Sync, plus tabs for changes, history and stashes.

## How Sync works

Sync is for when you have commits to push and there are also commits to pull. You do not need to undo or stash anything first.

1. It fetches.
2. It checks in memory whether the two sides conflict. If they do, it stops, lists the files and changes nothing.
3. It checks whether incoming commits touch a file you are still editing. If they do, it stops and offers to stash your edits.
4. It merges, or rebases if you choose that in settings. Other uncommitted edits stay in place.
5. It pushes. If someone pushed in the meantime, it starts again once.

Pull does the same without pushing. Nothing in the plugin force-pushes.

## Setup

Git must be installed on the daemon machine and able to reach your remotes without asking for a password, for example through an SSH agent or a credential helper. Conflict checks need Git 2.38 or newer.

Settings > Plugins > Git Commander has three options:

- **Fetch automatically**: on by default.
- **How often**: every 5 minutes by default.
- **When both sides have commits**: merge (default) or rebase. Rebase rewrites your unpushed commits and signs each one again.

## What it can do

- **Remote**: fetch all remotes, pull, push, sync, and publish a new branch.
- **Changes**: choose which files to commit, amend the last unpushed commit, and discard changes.
- **History**: see recent commits and undo the last one if it is not pushed. Undo keeps the changes.
- **Branches**: find, switch and create. If your edits block a switch, it offers to stash them.
- **Stashes**: save, restore and delete.
- **Diffs**: files and commits open in Paseo's own diff tabs.
- **Command Center**: Git: Fetch, Git: Pull, Git: Push and Git: Sync.

Discarding, deleting a stash and aborting a merge always ask first. Actions that change files also ask first while an agent is running in the workspace.

## Data and permissions

The plugin runs the `git` command on the daemon machine, in the folders of your open workspaces. It contacts only the remotes set up in those repositories. Its own settings are the only data it stores.

Auto-fetch starts when a Paseo app connects and continues until the plugin or daemon stops. It never asks for credentials. If a remote refuses access, auto-fetch pauses for that repository until you press Fetch.

## Limits

- It commits whole files, not single lines.
- It has no conflict editor. "Merge and resolve" starts the merge, and you or an agent fix the files.
- It lists up to 300 changed files.
- It does not create pull requests. Paseo's own Git button does.
