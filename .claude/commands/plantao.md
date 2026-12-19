---
description: Arms the WhatsApp message standby/monitor (cloud SSE) on the given chat or on the project's chat by context
allowed-tools: Bash, Read, Write, Edit
---

Arms a **cloud SSE Monitor** that wakes the agent on every new message in a WhatsApp chat, without depending on a local collector.

Follow the steps exactly as specified in the `plantao` skill:

1. **Identify the chat/slug**:
   - If the current project has `.claude/whatsapp.json`, use the `grupo` (slug) registered there.
   - Otherwise, if a chat is given by the user, resolve the slug through the panel API (`$REPO/scripts/plantao-candidatos.sh` or `curl $WAC_CLOUD_URL/api/groups/summary`).
   - If there is doubt or multiple candidates, ask the user before arming.

2. **Check whether the group has `watch: true` in the cloud**:
   - If `"watch": false`, turn it on via `POST $WAC_CLOUD_URL/api/groups` `{"id": "<jid>", "watch": true}`.

3. **Kill old zombie monitors** of the same chat.

4. **Arm the SSE Monitor**:
   - Run the script `plantao-stream.sh <slug> [slug...]` (or `--alertar`) with `Monitor(persistent: true)` — several chats fit in a single Monitor.
   - An immediate exit with code 3 = a standby for that set already exists; kill the old one instead of arming another.

5. **Confirm to the user** that the standby is active: received messages and their manual replies (`Você (celular)`) wake the agent; what the MCP sent does not.
