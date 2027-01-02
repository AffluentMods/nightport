import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  Button,
  Card,
  ChoiceCard,
  Dialog,
  EmptyState,
  FailedState,
  Field,
  Fold,
  LoadingState,
  Notice,
  Page,
  Row,
  SearchField,
  Section,
  Segments,
  StateMark,
  Switch,
  Tag,
  TextArea,
  TextInput,
} from '../../src/ui';
import { TeamUpPage } from '../../src/pages/TeamUpPage';

// The pages call the app only once something is pressed.
vi.mock('../../src/api', () => ({ api: {}, unwrap: () => new Promise(() => undefined) }));

describe('2.0 shared UI parts (src/ui)', () => {
  it('renders Page, Section, Card and Row with expected semantics', () => {
    const html = renderToStaticMarkup(
      createElement(
        Page,
        {
          title: 'Projects',
          subtitle: 'A project is a folder on this computer.',
          back: { label: 'Home', onClick: () => undefined },
          actions: createElement(Button, { kind: 'main', size: 'md', icon: 'plus' }, 'Add a folder'),
        },
        createElement(
          Section,
          { title: 'Active', card: true },
          createElement(Row, {
            icon: 'folder',
            title: 'Skylark',
            subtitle: '2 chats',
            trailing: createElement(StateMark, { state: 'waiting', label: 'Needs you' }),
            chevron: true,
            onClick: () => undefined,
          }),
        ),
      ),
    );
    expect(html).toContain('<h1 class="ui-page-title" tabindex="-1">Projects</h1>');
    expect(html).not.toContain('ui-page is-wide');
    expect(html).toContain('Projects');
    expect(html).toContain('A project is a folder on this computer.');
    expect(html).toContain('Add a folder');
    expect(html).toContain('Skylark');
    expect(html).toContain('Needs you');
    expect(html).toContain('<button type="button" class="ui-row"');
  });

  it('renders Button sizes (sm/md/lg) and kinds (main/plain/quiet/danger)', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(Button, { kind: 'main', size: 'lg' }, 'Start'),
        createElement(Button, { kind: 'plain', size: 'md' }, 'Look'),
        createElement(Button, { kind: 'quiet', size: 'sm' }, 'Skip'),
        createElement(Button, { kind: 'danger', size: 'md' }, 'Delete'),
      ),
    );
    expect(html).toContain('ui-btn kind-main size-lg');
    expect(html).toContain('ui-btn kind-plain size-md');
    expect(html).toContain('ui-btn kind-quiet size-sm');
    expect(html).toContain('ui-btn kind-danger size-md');
  });

  it('renders ChoiceCard, Switch, Segments, Field, SearchField and Fold', () => {
    const html = renderToStaticMarkup(
      createElement(
        Card,
        { padded: true },
        createElement(ChoiceCard, {
          title: 'Asks first',
          subtitle: 'Shows each change',
          selected: true,
          onClick: () => undefined,
        }),
        createElement(Switch, { checked: true, onChange: () => undefined, label: 'Simple view' }),
        createElement(Segments, {
          label: 'Kind',
          value: 'all',
          onChange: () => undefined,
          options: [
            { value: 'all', label: 'All' },
            { value: 'pics', label: 'Pictures', count: 3 },
          ],
        }),
        createElement(
          Field,
          { label: 'Name', htmlFor: 'name-in', hint: 'Short name' },
          createElement(TextInput, { id: 'name-in', defaultValue: 'Skylark' }),
        ),
        createElement(
          Field,
          { label: 'Notes', htmlFor: 'notes-in', error: 'Required' },
          createElement(TextArea, { id: 'notes-in' }),
        ),
        createElement(SearchField, {
          value: '',
          onChange: () => undefined,
          label: 'Search',
          shortcut: 'Ctrl K',
        }),
        createElement(Fold, { summary: 'Show the exact command' }, createElement('pre', null, 'npm test')),
      ),
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('Pictures');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Ctrl K');
    expect(html).toContain('<details');
    expect(html).toContain('Show the exact command');
  });

  it('renders all four still StateMark states with distinct shapes, words, and Tag tones', () => {
    const waiting = renderToStaticMarkup(createElement(StateMark, { state: 'waiting' }));
    const failed = renderToStaticMarkup(createElement(StateMark, { state: 'failed' }));
    const working = renderToStaticMarkup(createElement(StateMark, { state: 'working' }));
    const finished = renderToStaticMarkup(createElement(StateMark, { state: 'finished' }));
    const tag = renderToStaticMarkup(createElement(Tag, { tone: 'warn' }, '2'));
    expect(waiting).toContain('Waiting');
    expect(failed).toContain('Failed');
    expect(working).toContain('Working');
    expect(working).toContain('ui-state-ring');
    expect(finished).toContain('Finished');
    expect(finished).not.toContain('ui-state-ring');
    expect(working).not.toBe(finished);
    expect(tag).toContain('ui-tag tone-warn');
  });

  it('renders Dialog, EmptyState, LoadingState, FailedState and Notice with Undo', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(
          Dialog,
          {
            title: 'Rename chat',
            subtitle: 'Pick a short name.',
            onClose: () => undefined,
            footer: createElement(Button, { kind: 'main' }, 'Save'),
          },
          createElement('p', null, 'Body'),
        ),
        createElement(EmptyState, { icon: 'folder', title: 'Nothing yet', body: 'Add a folder.' }),
        createElement(LoadingState, { title: 'Loading projects' }),
        createElement(FailedState, { body: 'Disk read failed.', onRetry: () => undefined }),
        createElement(Notice, {
          message: 'Archived Offline forecasts.',
          onUndo: () => undefined,
          onDismiss: () => undefined,
          floating: true,
        }),
      ),
    );
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Rename chat');
    expect(html).toContain('Nothing yet');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Try again');
    expect(html).toContain('Undo');
    expect(html).toContain('ui-notice tone-info is-floating');
  });

  it('renders new 2.0 pages with real content (never empty)', async () => {
    // These pages reach the app through the window, from the moment they are read in.
    vi.stubGlobal('window', { switchboard: {}, addEventListener: () => undefined });
    vi.stubGlobal('CSS', { supports: () => false });
    const { LibraryPage } = await import('../../src/pages/LibraryPage');
    const { GuidesPage } = await import('../../src/pages/GuidesPage');
    const { GuideDetailPage } = await import('../../src/pages/GuideDetailPage');
    const lib = renderToStaticMarkup(
      createElement(LibraryPage, {
        projectId: null,
        onOpenGuide: () => undefined,
        onOpenThing: () => undefined,
        onOpenMemory: () => undefined,
        onOpenSkills: () => undefined,
        onOpenGuides: () => undefined,
        onOpenMap: () => undefined,
        onSearch: () => undefined,
      }),
    );
    expect(lib).toContain('What they remember');
    expect(lib).toContain('Guides');

    const team = renderToStaticMarkup(
      createElement(TeamUpPage, {
        here: true,
        talks: [],
        teams: [],
        told: null,
        onTalkItOver: () => undefined,
        onSplitTheWork: () => undefined,
        onTrySideBySide: () => undefined,
        onTellSeveralChats: () => undefined,
        onOpenTold: () => undefined,
        onOpenTalk: () => undefined,
        onOpenTeam: () => undefined,
        onOpenCompare: () => undefined,
      }),
    );
    expect(team).toContain('Talk it over');
    expect(team).toContain('Was: Huddle');
    expect(team).toContain('Split the work');
    expect(team).toContain('Try it side by side');
    expect(team).toContain('Tell several chats the same thing');

    const guides = renderToStaticMarkup(
      createElement(GuidesPage, { project: null, onOpenGuide: () => undefined, onOpenHelp: () => undefined }),
    );
    expect(guides).toContain('Checked know-how your AIs use');
    expect(guides).toContain('Ask the guides in your own words');

    const detail = renderToStaticMarkup(
      createElement(GuideDetailPage, {
        guideId: 'mobile/perf/list-stutter',
        projectId: null,
        onBack: () => undefined,
      }),
    );
    expect(detail).toContain('data-id="mobile/perf/list-stutter"');
    expect(detail).toContain('Guides');
    vi.unstubAllGlobals();
  });
});
