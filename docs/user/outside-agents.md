# Outside agents

Agents that AmICited Desktop did not start can work with an environment through its MCP
server. They can read projects and threads, start and message threads, and
check which providers and models are available. This covers Claude Code or
Codex in your own terminal and other agents on this computer that support MCP. Each agent signs
in once, and you choose what it may do.

## Get the MCP URL

The MCP URL is the address of the AmICited Desktop server on this computer
followed by `/mcp`, for example:

```text
http://localhost:3873/mcp
```

Use `localhost`: signing in sends the agent's credentials to the environment,
and agents only do that over `https` or to `localhost`. The server answers only
on this computer, so agents on other machines cannot connect.

## Approve a sign-in

The first time an agent connects, it opens a sign-in page on the environment.
The page names the agent, and approval returns to a `localhost` address on
this computer.

Only approve a sign-in you just started. To approve, enter a pairing code from
**Settings → Access** or from `amicited auth pairing create` on the host. A
browser already signed in to the environment with permission to manage access
can approve without a code.

Then choose what the agent may do:

- **Read only** is the default. The agent can read projects and threads and see
  the available providers and models. It cannot change anything.
- **Supervised** through **Full access** also let it start, message and stop
  threads in every project. A thread it starts or steers cannot run with more
  permissions than the mode you chose.

## Claude Code

```sh
claude mcp add --transport http amicited-local http://localhost:3873/mcp
claude mcp login amicited-local
```

`claude mcp login` opens the sign-in page in your browser. `claude mcp list` shows `amicited-local` as connected
once you approve.

## Codex

```sh
codex mcp add amicited-local --url http://localhost:3873/mcp
codex mcp login amicited-local
```

`codex mcp login --no-browser` prints the sign-in URL instead of opening it.
`codex mcp list` shows `amicited-local` with OAuth once you approve.

## Other agents

Any agent on this computer that supports MCP servers over HTTP with OAuth can
connect. Give it the MCP URL and choose OAuth, and the agent finds the sign-in
settings itself.
Agents without OAuth support cannot connect.

## Scripts on the host

On the machine that runs the environment, `amicited thread` uses the same tools
without a sign-in:

```sh
id=$(amicited thread start . "Find why the tests are slow")
amicited thread send "$id" "Now fix it" --wait
amicited thread show "$id"
amicited thread list
```

`.` means the project that contains the current folder; a project id also
works. A new thread uses the project's default model and permission mode, and
runs in the project folder unless you pass `--worktree <base-branch>`. `send`
never interrupts: a busy thread gets the message as its next turn. Pass `-` as
the message to read it from stdin.

`--wait` prints the agent's reply. It exits 1 when the run fails or stops, and
2 when the agent waits for an answer you give in the app. Add `--json` for a
result that always includes the thread id.

## Remove an agent

Approved agents appear under **Settings → Access** like other clients.
Revoke one there to cut off its access immediately. A sign-in lasts 30 days;
after that the agent asks you to approve it again.
