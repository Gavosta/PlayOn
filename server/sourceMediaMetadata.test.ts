import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  buildSourceMediaTags,
  updateSourceMediaMetadata,
  validateSourceMetadataOutput,
  type SourceMetadataUpdate,
} from './sourceMediaMetadata.ts';

const temporaryDirectories: string[] = [];

async function createTempDir(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'playon-source-metadata-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true })
    )
  );
});

describe('source media metadata', () => {
  it('creates media tags only for changed catalogue metadata', () => {
    assert.deepEqual(
      buildSourceMediaTags(
        { title: 'Old', year: 2020, genre: 'Drama', seriesName: 'Series' },
        { title: 'New', year: 2021, genre: 'Drama', seriesName: 'Series' }
      ),
      { title: 'New', date: '2021' }
    );
  });

  it('rejects output files that do not contain the requested metadata', () => {
    assert.throws(
      () =>
        validateSourceMetadataOutput(
          { filePath: 'film.mp4', tags: { title: 'Updated title' } },
          { tags: {}, streams: [] }
        ),
      /n’a pas enregistré la métadonnée/
    );
    assert.doesNotThrow(() =>
      validateSourceMetadataOutput(
        { filePath: 'film.mp4', tags: { title: 'Updated title' } },
        { tags: { TITLE: 'Updated title' }, streams: [] }
      )
    );
  });

  it('replaces the source only after FFmpeg creates a staged output', async () => {
    const directory = await createTempDir();
    const filePath = path.join(directory, 'film.mp4');
    await fs.writeFile(filePath, 'original media');
    const capturedArgs: string[][] = [];
    const runFfmpeg = async (args: string[]) => {
      capturedArgs.push(args);
      await fs.writeFile(args.at(-1)!, 'remuxed media');
    };

    await updateSourceMediaMetadata(
      [{ filePath, tags: { title: 'Updated title' } }],
      { ffmpegPath: 'unused', runFfmpeg, verifyOutput: async () => {} }
    );

    assert.equal(await fs.readFile(filePath, 'utf8'), 'remuxed media');
    assert.ok(capturedArgs[0].includes('-c'));
    assert.ok(capturedArgs[0].includes('copy'));
    assert.ok(capturedArgs[0].includes('title=Updated title'));
    assert.deepEqual((await fs.readdir(directory)).sort(), ['film.mp4']);
  });

  it('keeps the original source intact when FFmpeg fails', async () => {
    const directory = await createTempDir();
    const filePath = path.join(directory, 'film.mp4');
    await fs.writeFile(filePath, 'original media');

    await assert.rejects(
      updateSourceMediaMetadata(
        [{ filePath, tags: { title: 'Updated title' } }],
        {
          ffmpegPath: 'unused',
          runFfmpeg: async () => {
            throw new Error('remux failed');
          },
          verifyOutput: async () => {},
        }
      ),
      /remux failed/
    );

    assert.equal(await fs.readFile(filePath, 'utf8'), 'original media');
    assert.deepEqual(await fs.readdir(directory), ['film.mp4']);
  });

  it('replaces attached artwork without re-encoding streams', async () => {
    const directory = await createTempDir();
    const filePath = path.join(directory, 'film.mp4');
    const coverPath = path.join(directory, 'cover.jpg');
    await fs.writeFile(filePath, 'original media');
    await fs.writeFile(coverPath, 'image');
    let capturedArgs: string[] = [];
    const update: SourceMetadataUpdate = {
      filePath,
      tags: {},
      coverChanged: true,
      coverPath,
    };

    await updateSourceMediaMetadata([update], {
      ffmpegPath: 'unused',
      ffprobePath: 'unused',
      probe: async () => [
        { index: 0, codec_type: 'video', disposition: { attached_pic: 0 } },
        { index: 1, codec_type: 'audio', disposition: { attached_pic: 0 } },
        { index: 2, codec_type: 'video', disposition: { attached_pic: 1 } },
      ],
      runFfmpeg: async (args) => {
        capturedArgs = args;
        const sourcePath = args[args.indexOf('-i') + 1];
        await fs.copyFile(sourcePath, args.at(-1)!);
      },
      verifyOutput: async () => {},
    });

    const firstMap = capturedArgs.indexOf('-map');
    const negativeMap = capturedArgs.indexOf('-map', firstMap + 2);
    assert.deepEqual(capturedArgs.slice(firstMap, firstMap + 2), ['-map', '0']);
    assert.deepEqual(capturedArgs.slice(negativeMap, negativeMap + 2), ['-map', '-0:2']);
    assert.ok(capturedArgs.includes('1:v:0'));
    assert.ok(capturedArgs.includes('attached_pic'));
    assert.ok(capturedArgs.includes('copy'));
  });

  it('rejects cover formats that do not support embedded pictures', async () => {
    const directory = await createTempDir();
    const filePath = path.join(directory, 'film.avi');
    const coverPath = path.join(directory, 'cover.jpg');
    await fs.writeFile(filePath, 'original media');
    await fs.writeFile(coverPath, 'image');

    await assert.rejects(
      updateSourceMediaMetadata(
        [{ filePath, tags: {}, coverChanged: true, coverPath }],
        {
          ffmpegPath: 'unused',
          ffprobePath: 'unused',
          probe: async () => [],
          verifyOutput: async () => {},
        }
      ),
      /n’est pas prise en charge/
    );
    assert.equal(await fs.readFile(filePath, 'utf8'), 'original media');
  });
});
