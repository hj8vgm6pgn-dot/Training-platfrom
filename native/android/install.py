"""Adds the BTC5 home-screen widget to the generated Android project.
Run from app/ after `npx cap add android`:  python3 ../native/android/install.py android
android/ is generated fresh on every Codemagic build, so the widget's files live here and are copied in."""
import pathlib, shutil, sys

here = pathlib.Path(__file__).resolve().parent
main = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'android').resolve() / 'app' / 'src' / 'main'
if not main.is_dir():
    sys.exit(f'no Android project at {main}')

src = here / 'src' / 'main'
for f in src.rglob('*'):
    if f.is_file():
        dest = main / f.relative_to(src)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(f, dest)
        print('added', dest.relative_to(main))

manifest = main / 'AndroidManifest.xml'
text = manifest.read_text(encoding='utf-8')
receiver = '''
        <receiver
            android:name="app.btc5.practice.RoundWidget"
            android:exported="false"
            android:label="@string/btc5_widget_label">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/btc5_round_widget_info" />
        </receiver>
'''
if 'app.btc5.practice.RoundWidget' not in text:
    if text.count('</application>') != 1:
        sys.exit('could not find </application> in AndroidManifest.xml')
    text = text.replace('</application>', receiver + '    </application>')
    manifest.write_text(text, encoding='utf-8')
    print('registered the widget in AndroidManifest.xml')
