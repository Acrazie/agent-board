# agent-flow

A Claude Code mod that draws the subagents of the current session as a live tree in a side pane, so you can see who spawned whom, which messages they send each other and when each one reports back.

- **`/agent-flow`** opens the pane. It also opens by itself the first time a subagent starts after the mod loads.
- **The top row**: the number of subagents, how many are running (or *au repos*), and how many messages they sent.
- **The tree** (desktop): one rounded card per agent under a *principal* card for the main conversation, each indented under the agent that spawned it. A card shows the agent's name (or type), its status at the right, its task description, and when it started or how long it ran, with its type and model. The border is orange and pulses while it runs, green once done, red on failure, grey when stopped.
- **Spawn links**: an elbow from the parent to the child. Dashed and moving while the child runs; once the child reports, the link takes the child's status color and its arrow points back up to the parent.
- **Message links**: a blue arc in the right margin between two agents that messaged each other (SendMessage, or a plugin's `$.session.send`), with a `✉ n` bubble counting the messages; arrowheads show which way they went. A dot runs along a link for a few seconds after a new message, spawn or report.
- **Hover** a card, a link or a bubble to read the prompt the agent got, the last messages and its report.
- **Under the tree**: a color legend, one dim line per running agent with its elapsed time, tool count and latest tool, and **Derniers échanges**, a collapsible section (closed at first) with the 5 latest messages and reports.
- **Terminal**: the same tree as text, with one line per message link.
- The tree and the exchanges are kept for the session and cleared by `/clear`. The tree shows the 40 most recent agents and the 40 most recently active message links.

UI labels are in French.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install agent-flow --marketplace Acrazie/agent-board
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

## Notes

- Only what happens after the mod loads is drawn: agents that ran before are not in the tree.
- A workflow's agents, teammates and remote agents send no report event, so their link changes color when their turn ends but never points back.
- The drawing changes only on a spawn, a message, a report or a status change; the running times tick in the text lines under it.

## Develop

```
claude --plugin-dir plugins/agent-flow
claude plugin validate plugins/agent-flow
claude plugin test plugins/agent-flow
```
