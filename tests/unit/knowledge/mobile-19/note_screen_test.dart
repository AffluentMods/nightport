// Runs the Dart of mobile/flutter-platform/widget-package-or-own-channel. check-dart.mjs takes lib/note_screen.dart out
// of the guide, so what somebody reads is what runs here.
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kn19_example/note_screen.dart';
import 'package:material_ui/material_ui.dart';

class Store {
  final written = <String>[];
  int running = 0;
  int most = 0;
  bool broken = false;

  Future<void> save(String text) async {
    running++;
    if (running > most) most = running;
    await Future<void>.delayed(const Duration(milliseconds: 50));
    running--;
    if (broken) throw StateError('no room');
    written.add(text);
  }
}

late Store store; // outside the widgets, since restarting builds them again

Widget app() => const _App();

class _App extends StatelessWidget {
  const _App();

  @override
  Widget build(BuildContext context) => MaterialApp(
    restorationScopeId: 'app',
    home: NoteScreen(save: store.save),
  );
}

void life(WidgetTester tester, List<AppLifecycleState> states) =>
    states.forEach(tester.binding.handleAppLifecycleStateChanged);
const hide = [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused];
const show = [AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed];

/// Opens the note on top of a first page, so that back has somewhere to go.
Future<void> openFromList(WidgetTester tester) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () =>
              Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => NoteScreen(save: store.save))),
          child: const Text('List'),
        ),
      ),
    ),
  );
  await tester.tap(find.text('List'));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => store = Store());

  testWidgets('fits a small screen with large text and the keyboard', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 568);
    tester.view.padding = const FakeViewPadding(top: 40, bottom: 24);
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearAllTestValues);
    await tester.pumpWidget(app());
    await tester.tap(find.byType(TextField));
    tester.view.viewInsets = const FakeViewPadding(bottom: 260);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'milk');
    await tester.pumpAndSettle(const Duration(seconds: 1));
    expect(tester.takeException(), isNull);
    expect(tester.getRect(find.byType(EditableText)).bottom, lessThanOrEqualTo(568 - 260));
    await tester.ensureVisible(find.text('Save'));
    await tester.pumpAndSettle();
    expect(tester.getRect(find.byType(FilledButton)).bottom, lessThanOrEqualTo(568 - 260));
  });

  testWidgets('saves once when the app is hidden, and not again without a change', (tester) async {
    await tester.pumpWidget(app());
    await tester.enterText(find.byType(TextField), 'milk');
    life(tester, hide);
    await tester.pump(const Duration(milliseconds: 100));
    expect(store.written, ['milk']);
    life(tester, show);
    life(tester, hide);
    await tester.pump(const Duration(seconds: 2));
    expect(store.written, ['milk']);
    life(tester, show);
  });

  testWidgets('never writes two at once, and the last text wins', (tester) async {
    await tester.pumpWidget(app());
    await tester.enterText(find.byType(TextField), 'a');
    await tester.tap(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.enterText(find.byType(TextField), 'ab');
    await tester.tap(find.text('Save'));
    await tester.pump(const Duration(seconds: 2));
    await tester.pump(const Duration(seconds: 2));
    expect(store.most, 1);
    expect(store.written.last, 'ab');
    expect(store.written.length, lessThanOrEqualTo(2));
  });

  testWidgets('a killed app comes back with the text and saves it', (tester) async {
    await tester.pumpWidget(app());
    await tester.enterText(find.byType(TextField), 'half a sentence');
    await tester.pump();
    final before = store..broken = true; // the process dies before anything is written
    store = Store();
    await tester.restartAndRestore();
    expect(before.written, isEmpty);
    expect(find.text('half a sentence'), findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(store.written, ['half a sentence']);
  });

  testWidgets('back saves and leaves; when saving fails it stays', (tester) async {
    await openFromList(tester);
    await tester.enterText(find.byType(TextField), 'milk');
    await tester.pump();
    store.broken = true;
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('milk'), findsOneWidget);
    expect(find.textContaining('Not saved yet'), findsOneWidget);
    store.broken = false;
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('List'), findsOneWidget);
    expect(store.written, ['milk']);
  });

  testWidgets('every end of the native call has an answer on the screen', (tester) async {
    final messenger = tester.binding.defaultBinaryMessenger;
    addTearDown(() => messenger.setMockMethodCallHandler(Scanner.channel, null));
    await tester.pumpWidget(app());
    Future<void> scan(Future<Object?> Function(MethodCall) native) async {
      messenger.setMockMethodCallHandler(Scanner.channel, native);
      await tester.tap(find.text('Scan'));
      await tester.pumpAndSettle();
    }

    await scan((_) async => throw MissingPluginException());
    expect(find.textContaining('There is no scanner here'), findsOneWidget);
    await scan((_) async => throw PlatformException(code: 'denied'));
    expect(find.textContaining('No access to the camera'), findsOneWidget);
    await scan((_) async => throw PlatformException(code: 'broken'));
    expect(find.textContaining('Scanning did not work'), findsOneWidget);
    await scan((_) async => null);
    expect(find.textContaining('instead'), findsNothing);
    await scan((_) async => '4006381333931');
    expect(find.text('4006381333931'), findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(store.written, ['4006381333931']);
  });
}
