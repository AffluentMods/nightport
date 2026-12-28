import { openSync, readSync, closeSync, lstatSync, opendirSync } from 'node:fs';
import path from 'node:path';
import type { GameEngine } from '../shared/game';
import type { WorkspaceId } from '../shared/workspace';

/** The packages a manifest asks for by name. Its comments, descriptions and settings are only text. */
function packagesIn(name: string, text: string): string[] {
  const lines = text.toLowerCase().split(/\r?\n/);
  const names = (s: string) => /^[a-z0-9][\w.-]*/.exec(s)?.[0].replaceAll('_', '-') ?? '';
  if (name === 'requirements.txt') return lines.map((l) => names(l.trim())).filter(Boolean);
  const out: string[] = [];
  if (name === 'pubspec.yaml') {
    let inside = false;
    let depth: number | null = null;
    for (const l of lines) {
      if (/^\s*(#|$)/.test(l)) continue;
      const indent = /^ */.exec(l)![0].length;
      if (!indent) {
        inside = /^(dev_)?dependencies:/.test(l);
        depth = null;
      } else if (inside) {
        depth ??= indent;
        const key = /^\s*([\w-]+)\s*:/.exec(l)?.[1];
        if (indent === depth && key) out.push(key);
      }
    }
    return out;
  }
  // pyproject.toml: lists of quoted names, or Poetry's tables with a line for each.
  let table = '';
  let list = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    const head = !list && /^\[+\s*([^\]]+?)\s*\]+\s*(#.*)?$/.exec(l);
    if (head) {
      table = head[1]!;
      continue;
    }
    if (/^tool\.poetry\.(group\.[^.]+\.)?(dev-)?dependencies$/.test(table)) {
      const key = /^"?([\w.-]+)"?\s*=/.exec(l)?.[1];
      if (key) out.push(names(key));
      continue;
    }
    const starts =
      table === 'project'
        ? /^dependencies\s*=\s*\[/.test(l)
        : /^(project\.optional-dependencies|dependency-groups)$/.test(table) && /^[\w."-]+\s*=\s*\[/.test(l);
    if (!list && !starts) continue;
    const items: string = list ? l : l.slice(l.indexOf('[') + 1);
    for (const m of items.matchAll(/"([^"]*)"|'([^']*)'|#.*/g)) out.push(names(m[1] ?? m[2] ?? ''));
    // An extra has brackets of its own, inside its quotes.
    list = !items.replace(/"[^"]*"|'[^']*'|#.*/g, '').includes(']');
  }
  return out.filter(Boolean);
}

// Bounded local hints only. Never load project code or follow a linked manifest.
export function detectWorkspaces(root: string, engine?: GameEngine) {
  const found = new Map<WorkspaceId, string>();
  const add = (id: WorkspaceId, reason: string) => {
    if (!found.has(id)) found.set(id, reason);
  };
  if (engine) add(engine === 'roblox' ? 'roblox' : 'game', 'Detected engine: ' + engine);
  /** True for a Flutter app: its web folder is one more way to build it, not a website. */
  function scan(dir: string): boolean {
    const files: string[] = [];
    try {
      const d = opendirSync(dir);
      try {
        for (let i = 0; i < 512; i++) {
          const e = d.readSync();
          if (!e) break;
          if (e.isFile() || e.isDirectory()) files.push(e.name);
        }
      } finally {
        d.closeSync();
      }
    } catch {
      return false;
    }
    const has = (...names: string[]) => names.some((n) => files.includes(n));
    const deps = new Set<string>();
    for (const name of ['package.json', 'manifest.json', 'requirements.txt', 'pyproject.toml', 'pubspec.yaml']) {
      if (!has(name)) continue;
      try {
        const file = path.join(dir, name);
        const st = lstatSync(file);
        if (!st.isFile() || st.size > 131072) continue;
        const fd = openSync(file, 'r');
        const b = Buffer.alloc(st.size);
        try {
          readSync(fd, b, 0, b.length, 0);
        } finally {
          closeSync(fd);
        }
        const text = b.toString('utf8');
        if (name.endsWith('.json')) {
          const m = JSON.parse(text);
          for (const key of Object.keys({ ...m.dependencies, ...m.devDependencies })) deps.add(key);
          if (m.bin) add('tools', 'Package exposes a command');
        } else for (const dep of packagesIn(name, text)) deps.add(dep);
      } catch {
        continue;
      }
    }
    const uses = (...names: string[]) => names.some((n) => deps.has(n));
    const flutter = has('pubspec.yaml') && uses('flutter');
    if (
      uses('electron', '@tauri-apps/api') ||
      has('src-tauri', 'forge.config.ts') ||
      (flutter && has('windows', 'macos', 'linux'))
    )
      add('desktop', 'Desktop application framework');
    if (
      has('android', 'ios', 'AndroidManifest.xml', 'Podfile') ||
      files.some((f) => f.endsWith('.xcodeproj')) ||
      uses('react-native', 'expo', 'flutter')
    )
      add('mobile', 'Mobile platform or framework');
    if (
      has('index.html', 'next.config.js', 'svelte.config.js') ||
      uses('react-dom', 'next', 'vue', 'svelte', '@angular/core', 'astro')
    )
      add('web', 'Browser UI framework or entry page');
    if (uses('express', 'fastify', 'fastapi', 'django', 'flask', '@nestjs/core') || has('server.ts', 'manage.py'))
      add('backend', 'Service framework or server entry point');
    if (
      uses('stripe', '@revenuecat/purchases-js') &&
      uses('firebase', 'firebase-admin', '@clerk/nextjs', '@supabase/supabase-js')
    )
      add('saas', 'Account and billing libraries');
    if (uses('openai', 'anthropic', '@anthropic-ai/sdk', 'langchain', 'transformers', 'ollama', '@google/genai'))
      add('ai', 'Model or retrieval library');
    if (uses('pandas', 'polars', 'pyspark', 'apache-airflow') || has('dbt_project.yml'))
      add('data', 'Pipeline or dataset tooling');
    if (uses('commander', 'yargs', 'click', 'typer')) add('tools', 'Command line framework');
    if (uses('com.unity.xr.openxr', '@react-three/xr', 'openxr') || has('OpenXR', 'XR'))
      add('vr', 'XR package or folder');
    if (uses('flame', 'phaser')) add('game', 'Game framework');
    return flutter;
  }
  const flutter = scan(root);
  for (const child of [
    'phone',
    'mobile',
    'web',
    'website',
    'desktop',
    'app',
    'api',
    'backend',
    'server',
    'frontend',
    'Packages',
    'Assets',
  ]) {
    if (flutter && child === 'web') continue;
    const dir = path.join(root, child);
    try {
      if (lstatSync(dir).isDirectory()) scan(dir);
    } catch {
      continue;
    }
  }
  if (found.has('game') && found.has('mobile')) add('mobile-game', 'Game and mobile targets found together');
  return Array.from(found, ([id, reason]) => ({ id, reason }));
}
