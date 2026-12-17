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

## How Generate works

Generate writes a commit message for the files you ticked and puts it in the message box. You can edit it, and nothing is committed until you press Commit.

By default this also happens when you open the dropdown with uncommitted changes. It runs once for each set of changes and never replaces a message you typed. It does not run while you are amending or merging. You can turn it off in settings and use the Generate button instead.

It works with any provider set up in Paseo, and picks a model in this order:

1. The model chosen in this plugin's settings. No other model is tried.
2. The models set for metadata generation in Paseo. No other model is tried.
3. Otherwise, a small model from the provider this workspace already uses, then the model its latest agent runs on, then small models from your other providers.

If a model fails, the next one in the list is tried. If none works, you see what each one reported.

It follows the same instructions as Paseo's own Commit button: `metadataGeneration.commitMessage.instructions` in the repository's `paseo.json`, and the metadata generation instructions set for the host.

## Setup

Git must be installed on the daemon machine and able to reach your remotes without asking for a password, for example through an SSH agent or a credential helper. Conflict checks need Git 2.38 or newer.

The gear in the dropdown opens the plugin's settings, also found under Settings > Plugins > Git Commander:

- **Fetch automatically**: on by default.
- **How often**: every 5 minutes by default.
- **Write when the dropdown opens**: writes a commit message without pressing Generate. On by default.
- **Generate with** and **Model**: automatic by default, or one provider and model for commit messages.
- **When both sides have commits**: merge (default) or rebase. Rebase rewrites your unpushed commits and signs each one again.

## What it can do

- **Remote**: fetch all remotes, pull, push, sync, and publish a new branch.
- **Changes**: choose which files to commit, generate a message, amend the last unpushed commit, and discard changes.
- **History**: see recent commits and undo the last one if it is not pushed. Undo keeps the changes.
- **Branches**: find, switch and create. If your edits block a switch, it offers to stash them.
- **Stashes**: save, restore and delete.
- **Diffs**: files and commits open in Paseo's own diff tabs.
- **Command Center**: Git: Fetch, Git: Pull, Git: Push and Git: Sync.

Discarding, deleting a stash and aborting a merge always ask first. Actions that change files also ask first while an agent is running in the workspace.

## Data and permissions

The plugin runs the `git` command on the daemon machine, in the folders of your open workspaces. Git contacts only the remotes set up in those repositories. The plugin's own settings are the only data it stores.

Generating a message sends the names and changes of the ticked files to the model's provider, through a hidden agent that is archived afterwards. When amending, the last commit is included. Files that usually hold secrets, such as `.env` and private keys, are sent by name only. This goes by file name, so a secret inside an ordinary source file is sent. By default this happens when you open the dropdown with uncommitted changes. With that setting off, nothing is sent unless you press Generate.

The hidden agent is told not to use tools. It runs in the provider's most careful mode, and tool requests are refused. A provider that never asks before running tools cannot be fully held to this.

Auto-fetch starts when a Paseo app connects and continues until the plugin or daemon stops. It never asks for credentials. If a remote refuses access, auto-fetch pauses for that repository until you press Fetch.

## Limits

- It commits whole files, not single lines.
- It has no conflict editor. "Merge and resolve" starts the merge, and you or an agent fix the files.
- It lists up to 300 changed files.
- Generate shortens large changes before sending them, so a message for a very large commit may miss details.
- It does not create pull requests. Paseo's own Git button does.
