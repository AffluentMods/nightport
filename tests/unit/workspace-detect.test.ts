import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectWorkspaces } from '../../electron/workspaces/detect';

let dir: string;
const put = (rel: string, text = '') => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};
const found = () => detectWorkspaces(dir).map((d) => d.id);

beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), 'np-detect-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('what kind of project a folder is', () => {
  it('goes by the packages a Python project asks for, not by the words around them', () => {
    put(
      'pyproject.toml',
      `[project]
name = "notes"
description = "Click here: a flask of ideas for the next pandas story"
keywords = ["openai", "django"]
# dependencies = ["fastapi"]
dependencies = [
  "typer[all]>=0.12", # not flask
]

[tool.ruff]
select = ["polars"]
`,
    );
    expect(found()).toEqual(['tools']);
  });

  it('reads the other ways Python projects name their packages', () => {
    put('pyproject.toml', '[project]\ndependencies = ["uvicorn", "FastAPI>=0.1"]\n');
    expect(found()).toEqual(['backend']);
    put('pyproject.toml', '[tool.poetry.dependencies]\npython = "^3.12"\npandas = { version = "2" }\n');
    expect(found()).toEqual(['data']);
    put('pyproject.toml', '[project.optional-dependencies]\nllm = ["anthropic"]\n[tool.x]\nname = "flask"\n');
    expect(found()).toEqual(['ai']);
    rmSync(path.join(dir, 'pyproject.toml'));
    put('requirements.txt', '# django was here\npolars==1.2  # not flask\n-r more.txt\n');
    expect(found()).toEqual(['data']);
  });

  it('sees the systems a Flutter app is built for, and no website in its web folder', () => {
    put(
      'pubspec.yaml',
      `name: moor
description: Next to flame and svelte.
dependencies:
  flutter:
    sdk: flutter
  http: ^1.0.0
flutter:
  uses-material-design: true
`,
    );
    put('web/index.html');
    put('android/app/build.gradle');
    expect(found()).toEqual(['mobile']);
    mkdirSync(path.join(dir, 'windows'));
    expect(found()).toEqual(['desktop', 'mobile']);
  });

  it('still finds a website kept in a folder of its own', () => {
    put('web/index.html');
    put('requirements.txt', 'flask\n');
    expect(found().sort()).toEqual(['backend', 'web']);
  });
});
