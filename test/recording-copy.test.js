import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const recording = html.match(/<section id="recording"[^>]* hidden>([\s\S]*?)<\/section>/)?.[1] ?? '';

test('only the REC panel explains automatic saving and how to finish the clip', () => {
  const text = recording.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.match(text, /REC .*se salvează automat pe laptop/);
  assert.match(text, /„Oprește și salvează”.*așteaptă.*„Salvat”/);
  assert.ok(!html.replace(recording, '').includes('se salvează automat pe laptop'));
});

test('stop is primary and the optional time marker explains that it cannot save the clip', () => {
  const stop = html.match(/<button id="stop"[^>]*>.*?<\/button>/)[0];
  assert.match(stop, /class="primary"/);
  assert.match(stop, /hidden>Oprește<\/button>/);
  const marker = recording.match(/<button id="markX"[^>]*>Am făcut X<\/button>/)?.[0];
  assert.ok(marker);
  assert.doesNotMatch(marker, /primary/);
  assert.match(marker, /aria-describedby="markHint"/);
  const hint = recording.match(/<p id="markHint">([^<]+)<\/p>/)[1];
  assert.match(hint, /opțional/i);
  assert.match(hint, /momentul/);
  assert.match(hint, /nu salvează clipul/i);
});

test('the archive notice stays outside REC and explains when saving is enabled', () => {
  const notice = html.match(/<section id="archive"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.match(notice, /Dacă arhivarea e bifată la pornire/);
  assert.match(notice, /id="archiveStatus" role="status"/);
  assert.doesNotMatch(recording, /id="archiveStatus"/);
});
