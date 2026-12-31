# Skylark connector proposal

Design only. Off by default. No hosts, tokens or remote commands are configured by this document.

## What the desktop apps can support

Use a Nightport connector to the existing Skylark desktop MCP service. Nightport's main process owns the local client. The default endpoint is http://127.0.0.1:47390/mcp. Do not register the raw service as a general provider tool. A chat receives only Nightport operations with opaque, chat-bound references. Never expose the app token or raw host and session listings.

Checked against Skylark source 38923ea1b, particularly lib/features/mcp/mcp_service.dart, mcp_requests.dart, mcp_scopes.dart and tool/mcpb/plugin/README.md. This was a source review. Installed versions and plan access still need testing.

## First connection

1. Open Skylark on this computer. In Settings > AI > MCP server enable the local MCP service and create a dedicated read-only app identity. Use separate tokens for different trust levels where available. With a shared token, Skylark sees only one app and Nightport alone distinguishes its chats. Select individual hosts. Begin with a non-production host and a restricted server login.
2. In Nightport choose a project, chat and AI profile. Bind the local connector to that identity and select a subset of hosts. Show the owner which outputs could reach a hosted model before enabling any reads.
3. Preview exactly what this chat can see. Start with aliases only. Test removal in Skylark and confirm the chat loses access. Never silently fall back to another account.

Skylark owns SSH credentials, host verification and terminal sessions. Its existing desktop MCP interface requires a separate app token. Keep that credential in protected local storage with access restricted to the connector. Never put it in a prompt, project, CLI argument, log or provider configuration. Use the configured local endpoint only and reject redirects. If the provider can access an unrestricted copy of the same connector or read the credential directly, per-chat isolation cannot be promised. Disable that configuration.

## Permissions

Use the intersection of Skylark's host scope, the Nightport grant and the server login's rights. The app supplies stable project, chat and profile IDs. Model text cannot choose its identity. Bind grants to the actual host and login, not the display name. Recheck on dispatch. No implicit inheritance to builders, forks, huddles, scheduled jobs or changed profiles.

| Owner choice | Allowed operations |
| --- | --- |
| Hidden | No discovery or calls |
| Inventory | Selected aliases only. Strip addresses, usernames, groups and tags |
| Read selected output | Only an owner-opened, explicitly selected session. Preview the exact excerpt locally and require approval before sharing it with the model. No new sessions or commands, even for disk usage |
| Ask each time | Show the owner the chat, AI, host, login and exact command in a dedicated session. Require Skylark approval every time |
| Approved deployment | Future capability for a named job on one destination. No general terminal permission |

Nightport Auto and a lead's approval never replace owner approval in Skylark. Deny on timeout, cancellation, changed target, revoked identity or unavailable app. Discard outstanding results on revocation. Never retry an uncertain write automatically.

## Delivery order

1. Offer connection status, filtered aliases and owner-selected output. Use a separate terminal for each chat. Revoke the session binding when the terminal closes, the account changes or the owner locks Skylark. Never read unrelated scrollback. Skylark output can contain secrets, so automatic masking alone is insufficient.
2. Add command requests only after testing in an isolated VM. Require a separate write-capable identity. Skylark types into an interactive terminal with its current directory and privileges. Require a dedicated low-privilege login and show the owner the target and command. Never share an elevated shell. Keep scripts disabled. Serialize requests. Skylark allows two minutes to approve and up to two minutes to observe output. A returned screen does not establish completion or an exit code. After a disconnect following dispatch, report that the command may have run and require owner reconciliation.
3. Defer fixed status checks and automatic deployments until Skylark offers a constrained non-terminal job interface. Require a structured outcome, expiry, revocation and execution limits. Changing a job invalidates prior approval. No unattended execution through the present terminal interface.

## Boundaries for implementation

An agent with unrestricted local shell and file access may have independent access to credentials. Enforce isolation at the OS and server level before relying on per-chat restrictions.

The existing Skylark MCP service exposes terminal output, commands and scripts. Host scoping alone does not isolate sessions. Keep the raw service private to a local broker. Hide all unlisted tools and block cross-chat terminal access. Treat output as untrusted, limit it, remove sensitive values and ask before exposing new data to a model. Log only action identifiers, decisions and outcomes.

Unattended work needs a separate Skylark-supported operation. A fixed server-side website deployment script could select an approved artifact, stage it in one site directory, run fixed checks, switch versions and roll back on failed health checks. Bind approval to the job definition, source, target and named choice. Changes require owner review. Enforce limits on the server with a separate account per role or VM. A command prefix or model judgement cannot establish read-only access.

## Skylark integration contract v2

Version 2 settled 30 December 2026. The connector is planned. Target 6.1.1 only until tools/list advertises each extension. No end-to-end compatibility claim has been verified. Discover tools under the actual credential after pairing and after access changes. Presence means the server supports a request, never that the chat has permission.

- For an explicitly selected 6.1.1 connection, enforce chat restrictions locally. If a scoped connection loses its grant or tools, stop. Never silently substitute a parent token or an older terminal operation.
- Handle request_access only inside the main process from an owner-facing setup action. Request one grant per chat. Validate access_id, label, host_ids, read_only, hide_addresses and ends_at alongside the one-time token. Reject incomplete grants. Treat these as an upper bound because the owner can narrow access later. Keep the returned secret out of generic MCP results, provider configuration, recordings and diagnostics. Store the child token with protected storage and bind to the local project, chat, AI profile and parent identity. Refuse setup if protected storage is unavailable. After local removal direct the owner to revoke the grant in Skylark.
- Prefer run_once for interactive requests when available. Require approval in Skylark for each command.
- Use list_jobs and run_job only for jobs the owner explicitly enabled for this child grant. No inheritance. Bind each selection to job ID, host_id and revision. Send the exact selected choice name from the owner-defined list of up to 20 fixed commands. Never send parameters, a release number or command text to run_job. A job_changed refusal invalidates the selection. Refresh and require fresh review.
- Generate a new request_id for each explicit run_once or run_job operation. Require a matching response ID. Only not_sent with sent=false confirms no dispatch. A finished response needs sent=true and an exit code or signal. A signal or nonzero exit is not success. Treat timed_out, connection_lost and missing or inconsistent responses as unknown outcomes. Skylark forgets deduplication records on lock or close. Never automatically resubmit. Disclose truncated streams. stdout and stderr each have a 256 KB cap.
- Serialize calls with a five-minute deadline per dispatched request. Recheck scope when a queued request reaches the front. Cancellation removes unsent work.

## Verification before enabling

Use two fake hosts, two chats and two AI profiles. Test denied discovery, swapped IDs, changed login, revoked token, stale approvals, malicious terminal instructions, sensitive output, duplicate submission and disconnect after dispatch. Verify that removing access stops pending calls and that no raw token or unapproved host appears in provider input. Test against an isolated VM before offering deployment automation.
