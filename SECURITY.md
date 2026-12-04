# Security

## Reporting a problem

Please report security problems privately through GitHub's "Report a vulnerability" button on
this repository's Security tab, not in a public issue. Include what you found, how to reproduce
it, and the Nightport version. If you can't use GitHub, email contact@affluentlabs.dev. You'll get
an answer as soon as it has been looked at.

## How Nightport handles your data

**API keys**
- Kept in the operating system's encrypted storage: Windows (DPAPI), the macOS Keychain, or a
  Linux keyring. On Linux without a keyring, Nightport refuses to store a key rather than keep
  it as plain text.
- A key is read when a chat starts and goes only into that provider's request headers. It is
  never shown again, logged, or sent to your phone.
- A key only goes to the address it was entered for: changing a connection's address asks for
  the key again. Provider requests never follow redirects.
- Plain `http://` only goes to addresses on your own computer or local network.
- What a provider says in an error is never shown or stored (a misconfigured proxy can echo a key
  in it); Nightport shows its own sentence instead.

**Your files**
- A chat can't read anything until you turn on project access for it, and it asks first. Access
  is tied to that chat, its folder and its connection; changing any of them turns it off.
- The tools are list, read and search, read only, inside that one folder. Links, short names and
  letter case are resolved before the check, so nothing outside the folder can be reached.
  Alternate data streams, device names and device paths are refused.
- Secret files (such as `.env` files, keys and credentials) are blocked by read rules you can see
  and change in Settings.
- Each reply has limits: tool calls, bytes read, size of the provider's answer, and time.

**Your phone (Desktop link)**
- Off until you turn it on. HTTPS only, with a certificate made on your computer; the phone pins
  it from the QR code and accepts nothing else.
- The pairing code is good for 10 minutes and for one try. Each phone gets its own key; the
  desktop keeps only its hash. Removing a phone cuts it off at once.
- A paired phone can read and drive your chats and huddles. It can't see or change keys,
  connections, read rules or project access, and it can't pair another phone.
- Limits on calls, uploads, connections and streams protect the desktop from a misbehaving phone.

**Nothing else**
- Nightport has no servers, accounts, analytics or telemetry. The update check fetches one signed
  file from the downloads site and verifies every download before it runs.
