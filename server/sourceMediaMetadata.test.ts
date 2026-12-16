import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { execFileSync } from 'node:child_process';
import {
  buildSourceMediaTags,
  buildSyncedSourceFilename,
  cleanupStalePlayonTempFiles,
  filterTagsForContainer,
  resolveUniqueTargetFilePath,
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

  it('filters unsupported container tags so title and year still persist on MP4 and AVI', () => {
    const rawTags = {
      title: 'Inception',
      date: '2010',
      subtitle: 'Dream within a dream',
      cast: 'Leonardo DiCaprio',
      show: 'Series',
    };
    assert.deepEqual(filterTagsForContainer('movie.mp4', rawTags), {
      title: 'Inception',
      date: '2010',
      show: 'Series',
    });
    assert.deepEqual(filterTagsForContainer('movie.avi', rawTags), {
      title: 'Inception',
      date: '2010',
    });
    assert.deepEqual(filterTagsForContainer('movie.mkv', rawTags), rawTags);
  });

  it('builds clean source filenames for movies, episodes, and audio tracks', () => {
    assert.equal(
      buildSyncedSourceFilename(
        { title: 'Avatar : La Voie de l’eau', year: 2022, mediaKind: 'video' },
        'Avatar.2022.1080p.mkv'
      ),
      'Avatar - La Voie de l’eau (2022).mkv'
    );
    assert.equal(
      buildSyncedSourceFilename(
        { title: 'Inception (2010)', year: 2010, mediaKind: 'video' },
        'old_name.mp4'
      ),
      'Inception (2010).mp4'
    );
    assert.equal(
      buildSyncedSourceFilename(
        {
          title: 'Pilot',
          year: 2008,
          seriesName: 'Breaking Bad',
          seasonNumber: 1,
          episodeNumber: 1,
          mediaKind: 'video',
        },
        'bb.s01e01.mkv'
      ),
      'Breaking Bad - S01E01 - Pilot (2008).mkv'
    );
    assert.equal(
      buildSyncedSourceFilename(
        { title: 'Time', year: 2010, mediaKind: 'audio' },
        '03 - Old Track.mp3'
      ),
      '03 - Time (2010).mp3'
    );
  });

  it('avoids overwriting an existing different file when resolving target path', async () => {
    const directory = await createTempDir();
    const current = path.join(directory, 'old.mp4');
    const occupied = path.join(directory, 'Title (2024).mp4');
    await fs.writeFile(current, 'a');
    await fs.writeFile(occupied, 'b');

    assert.equal(
      resolveUniqueTargetFilePath(directory, 'Title (2024).mp4', current),
      path.join(directory, 'Title (2024) (2).mp4')
    );
    assert.equal(
      resolveUniqueTargetFilePath(directory, 'Title (2024).mp4', occupied),
      occupied
    );
  });

  it('writes title and year metadata to real MP4 and MKV files even with auxiliary tags', async () => {
    const directory = await createTempDir();
    for (const ext of ['.mp4', '.mkv']) {
      const filePath = path.join(directory, `sample${ext}`);
      execFileSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=0.3', '-c:v', 'mpeg4', filePath],
        { stdio: 'ignore' }
      );
      await updateSourceMediaMetadata(
        [
          {
            filePath,
            tags: {
              title: 'Nouveau Titre',
              date: '2025',
              subtitle: 'Tag secondaire',
              cast: 'Acteur Test',
            },
          },
        ],
        { ffmpegPath: 'ffmpeg', ffprobePath: 'ffprobe' }
      );
      const probed = JSON.parse(
        execFileSync('ffprobe', ['-v', 'error', '-show_format', '-of', 'json', filePath], {
          encoding: 'utf8',
        })
      ) as { format?: { tags?: Record<string, string> } };
      const tagsLower = Object.fromEntries(
        Object.entries(probed.format?.tags || {}).map(([k, v]) => [k.toLowerCase(), v])
      );
      assert.equal(tagsLower.title, 'Nouveau Titre');
      assert.equal(tagsLower.date, '2025');
    }
  });

  it('cleans up stale .playon-<uuid> temp files in source folders without deleting real media or backups', async () => {
    const directory = await createTempDir();
    const nestedDir = path.join(directory, 'Films');
    await fs.mkdir(nestedDir, { recursive: true });

    const realMovie = path.join(nestedDir, 'Mon Film (2024).mp4');
    const staleTemp = path.join(nestedDir, '.playon-a2c46a2c-64df-48a3-8573-ba732905c694.mp4');
    const staleCover = path.join(nestedDir, '.playon-cover-a2c46a2c-64df-48a3-8573-ba732905c694.jpg');
    const backupFile = path.join(nestedDir, '.playon-backup-a2c46a2c-64df-48a3-8573-ba732905c694.mp4');
    const recentTemp = path.join(nestedDir, '.playon-11111111-2222-3333-4444-555555555555.mkv');

    await fs.writeFile(realMovie, 'movie');
    await fs.writeFile(staleTemp, 'stale');
    await fs.writeFile(staleCover, 'cover');
    await fs.writeFile(backupFile, 'backup');
    await fs.writeFile(recentTemp, 'recent');

    const pastTime = new Date(Date.now() - 10 * 60 * 1000);
    await fs.utimes(staleTemp, pastTime, pastTime);
    await fs.utimes(staleCover, pastTime, pastTime);
    await fs.utimes(backupFile, pastTime, pastTime);

    const removed = cleanupStalePlayonTempFiles([directory], { minAgeMs: 5 * 60 * 1000 });
    assert.equal(removed, 2);
    assert.deepEqual((await fs.readdir(nestedDir)).sort(), [
      '.playon-11111111-2222-3333-4444-555555555555.mkv',
      '.playon-backup-a2c46a2c-64df-48a3-8573-ba732905c694.mp4',
      'Mon Film (2024).mp4',
    ]);

    const removedOnStartup = cleanupStalePlayonTempFiles([directory], { minAgeMs: 0 });
    assert.equal(removedOnStartup, 1);
  });
});
