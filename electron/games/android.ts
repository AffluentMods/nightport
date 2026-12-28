import path from 'node:path';
import type { EngineLook } from './engines';

// What Unreal needs to build for Android: it reads ANDROID_HOME, NDKROOT and JAVA_HOME, and stops with "Sdk: not
// found" when they aren't set, even with everything installed in its usual place. These are filled in for its own
// process only, and only the ones that aren't set. What was chosen in Unreal's own project settings still wins.

type Version = readonly [number, number];

/** "r27c" and "27.2.12479018" are the same one: the letter is the second number, from b = 1. */
export function ndkVersion(text: string): Version | null {
  const named = /^r(\d+)([a-z])?$/i.exec(text.trim());
  if (named) return [Number(named[1]), named[2] ? named[2].toLowerCase().charCodeAt(0) - 97 : 0];
  const dotted = /^(\d+)\.(\d+)\./.exec(text.trim());
  return dotted ? [Number(dotted[1]), Number(dotted[2])] : null;
}

const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1];

/** The installed NDK to give an engine that names a wanted one and a range: the wanted one, else the newest in it. */
export function pickNdk(installed: readonly string[], sdkJson: string): string | null {
  let want: { MainVersion?: unknown; MinVersion?: unknown; MaxVersion?: unknown; ndk?: unknown };
  try {
    want = JSON.parse(sdkJson) as typeof want;
  } catch {
    return null;
  }
  const at = (v: unknown) => (typeof v === 'string' ? ndkVersion(v) : null);
  const min = at(want.MinVersion) ?? at(want.MainVersion);
  const max = at(want.MaxVersion) ?? at(want.MainVersion);
  if (!min || !max) return null;
  const fits = installed
    .flatMap((name) => {
      const v = ndkVersion(name);
      return v && compare(v, min) >= 0 && compare(v, max) <= 0 ? [{ name, v }] : [];
    })
    .sort((a, b) => compare(b.v, a.v));
  return fits.find((f) => f.name === want.ndk)?.name ?? fits[0]?.name ?? null;
}

/** The variables to add for Unreal at `root`. Empty when all are set, or when there is nothing to point at. */
export function androidEnv(root: string, l: EngineLook): Record<string, string> {
  const out: Record<string, string> = {};
  const usual =
    l.platform === 'win32'
      ? path.join(l.env.LOCALAPPDATA ?? '', 'Android', 'Sdk')
      : path.join(l.env.HOME ?? '', l.platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk');
  const sdk =
    l.env.ANDROID_HOME || l.env.ANDROID_SDK_ROOT || (l.there(path.join(usual, 'platform-tools')) ? usual : '');
  if (sdk && !l.env.ANDROID_HOME) out.ANDROID_HOME = sdk;
  if (sdk && !l.env.NDKROOT) {
    const ndk = pickNdk(
      l.list(path.join(sdk, 'ndk')),
      l.read(path.join(root, 'Engine', 'Config', 'Android', 'Android_SDK.json')),
    );
    if (ndk) out.NDKROOT = path.join(sdk, 'ndk', ndk);
  }
  if (!l.env.JAVA_HOME) {
    // The Java that comes with Android Studio.
    const jbr =
      l.platform === 'win32'
        ? path.join(l.env.ProgramFiles ?? 'C:\\Program Files', 'Android', 'Android Studio', 'jbr')
        : l.platform === 'darwin'
          ? '/Applications/Android Studio.app/Contents/jbr/Contents/Home'
          : path.join(l.env.HOME ?? '', 'android-studio', 'jbr');
    if (l.there(path.join(jbr, 'bin'))) out.JAVA_HOME = jbr;
  }
  return out;
}
