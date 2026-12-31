# Show how a sound changes a scene

**Question.** Does hearing the parts of one sound make people want to see the next breakdown? Test that with one real project, one decision and two opening cuts. This is a production experiment. The screenshots show engagement counts, but no reach, watch curves or comparison group.

## Capture one choice

Pick a two-second shot where the audience can see the exact frame of contact. A gate dropping into a catch works well. Lock the camera and render the same frames for every pass. Keep the first attempt if it explains a change you actually made. Ask a concrete question such as "Which version sounds heavier with your eyes closed?"

Capture the project editor with a clean demo profile. Use Nightport's real interface to show the brief, the revision request or the comparison you actually used. Label the audio timeline with the real editor's name. Never show a made-up Nightport mixer as a shipping feature. Hide private filenames, accounts and notifications. Only publish sound and footage cleared for this use.

| Seconds | Picture | Audio |
| --- | --- | --- |
| 0-2 | The gate lands. Caption "Why does this iron gate sound tiny?" | Just the latch |
| 2-4 | Same shot above the timeline. Highlight the first row. | Contact alone |
| 4-6 | Highlight the second row as the frame hits the ground. | Low impact alone |
| 6-8 | Show the empty hall behind the gate. Highlight the third row. | Room tail alone |
| 8-10 | Show the two dry rows playing together. | Contact and impact |
| 10-12 | Bring the room row back. | Full mix |
| 12-16 | Two identical shots labelled A and B. | Dry then wet, loudness matched |
| 16-18 | Hold on the space behind the gate. | Let the tail decay. Ask "Which room would you put behind this door?" |

Keep the event aligned across cuts. If a decay lasts longer, extend the shot instead of chopping it. For Blender, show blockout, materials and final lighting with the same camera. For a utility app, substitute the same action with and without its actual sound. If the app only has one sound file, show the source editor or label an alternate mix as a design study.

## Make the rows truthful

Export three stems from the same start and end points, including leading silence, at the same sample rate and channel layout. Print shared effects only once. A single stereo bounce cannot prove which tracks made it. If stems are unavailable, record real mute and solo passes or show the finished waveform once.

Run this on each stem, changing both filenames and the color. Use the resulting images as static lanes beneath a shared moving playhead. The peak option helps a short transient remain visible. Label each lane in words, dim muted lanes, and avoid covering the action with platform controls.

~~~sh
ffmpeg -v error -i contact.wav -filter_complex showwavespic=s=864x120:filter=peak:colors=0x55E2C2 -frames:v 1 contact.png
~~~

For an alignment check, sum already balanced stems with adequate headroom. This command disables automatic scaling and can clip. Inspect peak levels before playback. Use the real mix for publication if the master bus uses compression, limiting or other nonlinear processing.

~~~sh
ffmpeg -v error -i contact.wav -i body.wav -i room.wav -filter_complex amix=inputs=3:duration=longest:normalize=0 -c:a pcm_s16le sum.wav
~~~

Checked locally on 2026-12-31 with three disposable mono 48 kHz files. Each contained one test impulse. FFmpeg wrote three PNGs and the sum preserved all three positions (24000, 48000, 72000) and amplitudes (4000). That checks timing, not perceived quality. Check the export on a phone, with headphones and muted. If the low impact disappears on a phone, audition an audible midrange layer before increasing bass.

## Decide what to repeat

Try a second opening with the full mix first and remove the room on the next pass. Keep the rest identical. Log audience, platform, duration, reach, average percentage viewed, shares per thousand reached and comments that identify a specific layer. Compare within the same platform and observation window. Treat sequential posts as directional evidence. A spike can reflect confusion, and a loudness difference can dominate the choice. Repeat on a second scene before adopting a format.

[FFmpeg filter reference](https://ffmpeg.org/ffmpeg-filters.html#showwavespic) and [amix options](https://ffmpeg.org/ffmpeg-filters.html#amix), checked 2026-12-31 against the installed filters and fixture outputs.
[YouTube retention guidance](https://support.google.com/youtube/answer/9314415?hl=en), accessed 2026-12-31. Highlighted key moments require at least 60 seconds and 100 views. For this 18-second cut use available metrics and viewer feedback. No reach increase is guaranteed.
