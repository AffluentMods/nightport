# Pairing a phone by a typed code

For the person who reviews this. The phone is let in after eight letters are typed on it, both screens show the same
six-digit number, and somebody says yes on both sides. It is for a phone whose camera can't be used. The square code
stays as it was.

**It is switched off.** `TYPED_PAIRING` in `electron/link/typed-pairing.ts` and `typedPairing` in
`phone/lib/link/typed_pairing.dart` are both false, and a test checks that they agree. Off, the PC shows no letters and
answers the three calls as a PC that never heard of them. Before it goes on, somebody who didn't build it has to read
it, best a cryptographer.

## Where to look

| File | What it holds |
|---|---|
| `electron/link/pair-math.ts` | The math: code, CPace, seals, number. Pure. About 60 lines of it are written by hand |
| `electron/link/typed-pairing.ts` | What the PC allows: tries, times, one run, the question |
| `electron/link/server.ts`, `service.ts` | The three calls, and how it joins the rest of the link |
| `phone/lib/link/pair_math.dart` | The same math in Dart |
| `phone/lib/link/typed_pairing.dart` | The phone's side: finding the PC, the exchange, the words for each refusal |
| `src/settings/pages/TypedCode.tsx`, `phone/lib/ui/pair_code_screen.dart` | What people see |
| `electron/link/same-phone.ts`, `phone/lib/link/same_phone.dart` | A phone that is paired again, "Paired again" below |
| `tests/fixtures/pair-vectors.json` | One file of numbers both apps are tested against, the draft's own among them |

Written by hand, because no maintained library has it for both Node and Dart: the hash to a curve point (Elligator 2)
and how the parts are put together. X25519, SHA-256, SHA-512, HMAC and the random values come from `node:crypto`, and
from `package:cryptography` and `package:crypto`, which both apps already used.

## The code

Eight signs out of 31 (`23456789ABCDEFGHJKMNPQRSTUVWXYZ`).

- Signs 1 and 2: the last number of the PC's address, and a check over the whole code (0 to 2). Not secret. The check
  never leaves the phone, and catches about two of three typing mistakes before a try is used.
- Signs 3 to 8: the secret, one of 887,503,681, from `crypto.randomInt`.

It lives in the PC's memory for 10 minutes, for one phone and five begun runs. It ends when the page is left, the window
is loaded again or crashes, a new one is shown, another network is picked, the PC turns up in another network, the link
goes off or the app closes. An open question on the PC ends with it, as a no. No code is alive that isn't on the screen.
The square code is another matter: it also ends after one phone or 10 minutes, but leaving the page doesn't end it, as
its link may have been copied to somewhere.

## The messages

All three are `POST` with JSON, inside TLS, before the phone has a key. Bytes are base64url without padding. `lv(...)`
puts each part's length (LEB128) before it.

First the phone opens a TLS connection, accepts whatever certificate it is shown, and notes its SHA-256 as `fp`. Every
later connection of the run must show that certificate.

| Call | The phone sends | The PC answers |
|---|---|---|
| `/api/v1/pair/code/start` | `v` (1), `run` (16 random bytes), `y` (its CPace point), `promise` (SHA-256 of 16 random bytes it keeps back), `name`, `platform` | `y` (its point), `random` (16 random bytes) |
| `/api/v1/pair/code/prove` | `run`, `random` (what it promised), `seal` | `seal`, `pcName` |
| `/api/v1/pair/code/finish` | `run`, `same` (yes or no), `stopped` (with a no: somebody only went back), `identityKey` (its public relay key), `seal` | 202 while the PC has no answer yet; then `deviceId`, `deviceKey`, `pcId`, `pcName`, `pcIdentityKey`, `hosts`, `port` |

CPace is draft-irtf-cfrg-cpace-21, X25519 and SHA-512, in the order asker, answerer:

- `PRS`: the eight letters. `CI`: `lv("nightport-pair/1", "phone", "pc", fp)`. `sid`: `run`.
- `ADa`: `lv(name, platform, promise)`. `ADb`: the PC's random value.
- An all-zero X25519 result is refused on both sides.

With the session key `K`:

| Value | HMAC-SHA-512 with `K` over |
|---|---|
| Phone's seal | `lv("np-pair phone", y of the phone, ADa)` |
| PC's seal | `lv("np-pair pc", y of the PC, its random value, pcName)` |
| Finish seal | `lv("np-pair finish", run, "yes", "no" or "stop", identityKey)` |
| Number | `lv("np-pair number", phone's random, PC's random)`: the first 8 bytes, modulo 1,000,000 |

A "stop" ends the run like a "no". Only the words differ: No, it's different is a warning, going back is not.

The order matters. The PC counts a run before it answers. The phone proves the code first, so a guesser never learns
anything and never makes the PC ask. The key is made only after the yes on the PC and a sealed yes from the phone.

## What is kept

- **PC**: what a square code leaves too: the phone's id, name, dates, the SHA-256 of its key, its public relay key.
- **Phone**: the addresses, the port, the certificate's SHA-256, and its key in the Keychain or Keystore.
- **Nowhere**: the code, the number, the session key, the random values. The PC's log gets `link_typed_pair_failed` or
  `link_typed_pair_ended` with the other side's address.
- **In the PC's memory** the last run stays for 60 seconds, with the answer and the phone's key in it, so that an answer
  that got lost can be given again. It goes sooner when the phone uses its key, when that phone is removed, when the
  link goes off and when the network changes. It stays when the page is left or a new code is shown: else a lost answer
  would leave a phone in the list that never got its key.

## A phone that was let in, and then wasn't

- It says no after its key went out (it couldn't keep it, or Cancel was pressed in that moment): the PC removes it. The
  page says so if it still speaks of that phone. If a new code is on the screen, or the question about another phone,
  only the list changes.
- Its answer never arrives: the key counts as unused, and the phone leaves the list 10 minutes after it was let in. This
  holds for the square code too. The app uses its key right after pairing, and from then on it is good for 90 days
  after its last use.
- The system's notice that a phone was paired comes with the first use of the key, not before.

## Paired again

Not only for the typed letters: it holds for the square code and its parts typed by hand too, and it is **on**. It is
the phone's own doing, on its new key, after the pairing is complete. So a pairing that breaks off changes nothing, and
the old phone goes on working.

**What the phone proves it with.** Its identity key, X25519, made when it first pairs and used for the relay too. The
private half is in the Keychain or Keystore, for this device only, in no backup. It lasts as long as the app is
installed: over updates, pairings and removed PCs. It does not outlive a reinstall or wiped app data. Android removes
it with the app. iOS would keep it, and the app clears it at its first start. A phone without its old key can't be told
from any other, see "Not proven" below.

An X25519 key can't sign, so the proof is a Diffie-Hellman with a key the PC makes for this one question. It shows what
a signature would: who answers holds the private half now.

| Call, `POST` with the new phone key | The phone sends | The PC answers |
|---|---|---|
| `/api/v1/same-phone/ask` | nothing | `point` (a new X25519 public key), `random` (32 random bytes) |
| `/api/v1/same-phone/prove` | `seal` | `replaced`, `mayApproveAway` |

The seal is HMAC-SHA-512, keyed with SHA-512 of `lv("np-same-phone/1 key", the shared secret)`, over
`lv("np-same-phone/1", pcId, the new deviceId, the certificate's SHA-256, random, point, the phone's public key)`. All of it
is checked against the public key the new entry was paired with.

- One question at a time for each phone, good for one answer and 60 seconds. None more than 10 minutes after pairing.
- `samePhone` in `hello` says that the PC knows of this. An older PC doesn't say it and isn't asked. An older phone app
  doesn't look. Both work as before.
- **What it takes over:** the place and the name, from all older entries with the same key. **What it doesn't:** "Answer
  from anywhere". That goes off, and the page says so until it is set by hand. The old key is refused from then on, and
  what ran on it ends.
- The app asks once after pairing. If it is closed in that moment, both entries stay, as if it weren't proven.
- With ten phones in the list, the eleventh is refused before it can prove anything. Remove one first.

**Not proven.** Two entries of the same name both stay, with the dates they were connected and last seen. After the
pairing the page asks "Is this the same one?", and only a press removes the old one. For a phone that has the key of an
older entry it waits 15 seconds, since a newer app proves it by itself.

| Attack | What stops it (tests: `tests/unit/same-phone.test.ts`) |
|---|---|
| Send an old proof again | It fits one question, and a question takes one answer |
| Use a proof made for another PC, pairing or certificate | All three are in the seal |
| Know the public key and pair with it | The secret needs the private half |
| Pair with the name alone, or with no key | Nothing is replaced. I am asked |
| Pair with a key that forces the secret | All-zero results are refused |
| Break off the pairing, or the proof, halfway | The old entry goes in the same write that gives the new one its place |
| Use the old phone key to push the new one out | Only entries from before it go |

Every one of these needs a phone that was let in already, with a code from the PC's screen.

## Attacks

The attacker is on the same network, and can read, change and drop every packet.
Tests: **P** `tests/unit/typed-pairing.test.ts` (the real service over real HTTPS), **M** `tests/unit/pair-math.test.ts`,
**D** `phone/test/link/typed_pairing_test.dart` (the phone against a PC that cheats), **E**
`tests/e2e/typed-pairing.spec.ts` (the app), **W** `phone/test/ui/pair_code_test.dart` (the phone's pages).

| Attack | What stops it | Test |
|---|---|---|
| Guess the code | Five begun runs from everybody together, then it is dead. Three dead codes in 10 minutes: typing rests for 10 minutes | P "guessing" |
| Begin runs and drop them, to look for a number that fits | A begun run is a used try | P "a begun run counts" |
| Record it all, test codes at home | CPace: nothing that is sent can be tested against a code | not testable, rests on CPace |
| Stand in the middle with an own certificate | `fp` is in `CI`: two certificates, two keys | P, D |
| The same, knowing the code | Two keys, so two numbers; 1 in a million a run that they agree. **Rests on the person looking** | P "two numbers" |
| Play the PC | It can't make the PC's seal without the code. One guess for each press of Connect; after the second failure the phone advises the camera | D "not the PC", W |
| Read the code from the screen, pair an own phone | The PC asks, No has the focus. **Rests on the person looking** | E, P "two phones at once" |
| Open the promise to another value | The PC compares it with the SHA-256 | P |
| Send an old message again | Run numbers are good once, a proof fits one run, the code is spent | P "the code used twice" |
| Send a side its own seal back | Different labels | P, D |
| Points that force the key (7 known ones) | All-zero results are refused, and it costs a try | P, M, D |
| Change the phone's name, the PC's name, a no into a yes, or the relay key | Each is in a seal | P, D |
| Hide or turn letters in a name | Control and direction signs are taken out, 60 signs at most, in quotes after "It calls itself" | P, E, D |
| Put words on the phone's screen from a false PC | The phone shows only its own sentences | D "its own words" |
| Push the phone to a weaker way | There is none. An older PC leads to "too old" | P, D |
| Use up the tries so that nobody can pair | Not prevented. The PC says so, and the square code still works | P, E |
| Take the last answer | Only for a call sealed with this run's key | P |
| Send very many calls | 240 a minute from one address, counted before a body is read. Two phones that wait make 60 | P "very many calls" |
| Hide a live code behind what is said about an earlier phone | The page is told of an earlier phone only while no newer code or question is there | P "a no that comes late", E |

28 steps that stop something, 20 on the PC and 8 on the phone, were taken out one at a time: a test failed each time.

## What is assumed

- CPace is as strong as its authors say, and the draft's numbers stay as they are when it becomes an RFC.
- Comparing `fp` is enough to tie the run to the TLS connection. Dart gives no access to the TLS exporter.
- The person looks at both numbers. Against somebody who has read the code, that is the only protection.
- Elligator 2 on BigInt does not take the same time for every code. A code sees five runs at most, each with another
  point. The seals are compared in constant time.
- Whoever can read the PC's memory or its screen is out of scope. While recording, the letters are on neither screen.
  On the phone they are dots, also in the moment they are typed, with how many there are and a button that empties the
  box. What the system's own keyboard shows is not in the app's hands.

## Where it differs from the design

- The finish seal also covers yes or no and the relay key, and the PC's seal its name. In the design neither was sealed
  by itself, only sent inside TLS.
- A point that forces the key counts as a used try.
- The phone keeps the words of the 2.0 mockup for the compare page ("Is this your computer?").

## Open

- Somebody who didn't build it has read it and tried it (Task 203); what that found is repaired. No cryptographer has.
- Is a run number that the phone alone picks good enough? The PC refuses one it has seen for the same code.
- Real phones: iPhone's question about the local network (the phone takes "no route to host" for a refusal), and how
  often the address in the code is right in real homes.
- Android 17 wants `ACCESS_LOCAL_NETWORK` once the app targets API 37. It targets 36 now. The square code needs it too.
- If the phone is closed in the moment between the PC's answer and keeping it, the PC lists a phone that has no key, for
  10 minutes. Nobody can use it.
- A phone that is let in and can't reach the PC once in its first 10 minutes has to be paired again.
- The PC looks at its network once a minute. After it woke up in another one, an old code may be on the screen for that
  long; no phone finds the PC with it.
- Help and the release notes say nothing of this until it is switched on.
