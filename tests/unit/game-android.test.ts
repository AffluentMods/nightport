import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { androidEnv, ndkVersion, pickNdk } from '../../electron/games/android';
import type { EngineLook } from '../../electron/games/engines';

// Unreal finds the Android tools only through three variables: Nightport fills in the ones that aren't set.

// As Unreal 5.9 has it.
const SDK = JSON.stringify({ MainVersion: 'r27c', MinVersion: 'r27c', MaxVersion: 'r29', ndk: '27.2.12479018' });

const look = (env: NodeJS.ProcessEnv, ndks: string[], there: (f: string) => boolean = () => true): EngineLook => ({
  platform: 'win32',
  env,
  there,
  read: (f) => (f.endsWith('Android_SDK.json') ? SDK : ''),
  list: () => ndks,
  registry: async () => ({}),
  onPath: () => null,
});

describe('the NDK for Unreal', () => {
  it('reads both ways to write a version', () => {
    expect(ndkVersion('r27c')).toEqual([27, 2]);
    expect(ndkVersion('27.2.12479018')).toEqual([27, 2]);
    expect(ndkVersion('r29')).toEqual([29, 0]);
    expect(ndkVersion('side-by-side')).toBeNull();
  });

  it('takes the wanted one, else the newest in the range, else none', () => {
    expect(pickNdk(['28.2.13676358', '27.2.12479018'], SDK)).toBe('27.2.12479018');
    expect(pickNdk(['27.0.12077973', '28.2.13676358', '30.0.1'], SDK)).toBe('28.2.13676358');
    expect(pickNdk(['27.0.12077973'], SDK)).toBeNull();
    expect(pickNdk(['28.2.13676358'], 'not json')).toBeNull();
  });
});

describe('what is added for Unreal', () => {
  const sdk = path.join('C:\\Users\\me\\AppData\\Local', 'Android', 'Sdk');

  it('points at the usual folders when nothing is set', () => {
    expect(androidEnv('C:\\UE', look({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, ['28.2.13676358']))).toEqual({
      ANDROID_HOME: sdk,
      NDKROOT: path.join(sdk, 'ndk', '28.2.13676358'),
      JAVA_HOME: path.join('C:\\Program Files', 'Android', 'Android Studio', 'jbr'),
    });
  });

  it('leaves alone what is set, and adds nothing when there is nothing', () => {
    const set = { ANDROID_HOME: 'D:\\sdk', NDKROOT: 'D:\\ndk', JAVA_HOME: 'D:\\java' };
    expect(androidEnv('C:\\UE', look(set, ['28.2.13676358']))).toEqual({});
    expect(
      androidEnv(
        'C:\\UE',
        look({ LOCALAPPDATA: 'C:\\x' }, [], () => false),
      ),
    ).toEqual({});
  });
});
