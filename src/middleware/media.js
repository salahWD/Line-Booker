// Public images of company profiles (logo, cover, photo grid):
//   • uploaded as jpeg/png/webp only, checked from the file's bytes (not the browser's claim)
//   • stored under UPLOAD_DIR/media with a random name (never the uploaded name)
//   • served at /media/<file> with a strict name check, nosniff and a long cache (names never change)
// Payment proofs stay private in middleware/upload.js; nothing here can reach them.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { fileTypeFromFile } from 'file-type';
import { env } from '../config/env.js';
import { verifyCsrf } from './csrf.js';
import { AppError, badRequest } from '../utils/errors.js';
import { randomToken } from '../utils/codes.js';
import { t, runWithLang, translate } from '../locales/index.js';

const IMAGE_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);
const CONTENT_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const FILE_NAME = /^[A-Za-z0-9_-]{16,64}\.(jpg|png|webp)$/;

export const mediaDir = path.resolve(env.UPLOAD_DIR, 'media');
fs.mkdirSync(mediaDir, { recursive: true });

/** URL of a stored media file name (or null). */
export const mediaUrl = (fileName) => (fileName ? `/media/${fileName}` : null);

/** Deletes a stored media file; unknown or odd names are ignored. */
export async function removeMedia(fileName) {
  if (fileName && FILE_NAME.test(fileName)) await fsp.rm(path.join(mediaDir, fileName), { force: true });
}

const parser = multer({
  storage: multer.diskStorage({
    destination: mediaDir,
    filename: (req, file, cb) => cb(null, `${randomToken(16)}.upload`),
  }),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 6, fields: 10 },
  fileFilter: (req, file, cb) => (IMAGE_TYPES.has(file.mimetype) ? cb(null, true) : cb(badRequest(translate(req.lang, 'media.invalidFile')))),
});

async function discard(files) {
  await Promise.all(files.map((f) => fsp.rm(f.path ?? path.join(mediaDir, f.fileName), { force: true })));
}

/**
 * Parses up to `maxCount` images from the `field` input, checks CSRF and every file's real type,
 * then sets req.images = [{ fileName, size }]. Any bad file rejects the whole upload.
 */
export function imageUpload(field, maxCount = 1) {
  return (req, res, next) => {
    // multer calls back from the upload stream, outside the request's language context.
    parser.array(field, maxCount)(req, res, (err) => runWithLang(req.lang, () => {
      const files = req.files ?? [];
      if (err) {
        void discard(files);
        if (err.code === 'LIMIT_FILE_SIZE') return next(badRequest(t('media.fileTooLarge', { mb: env.MAX_UPLOAD_MB })));
        if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') return next(badRequest(t('media.tooMany')));
        return next(err instanceof AppError ? err : badRequest(t('media.invalidFile')));
      }
      verifyCsrf(req, res, async (csrfErr) => {
        try {
          if (csrfErr) {
            await discard(files);
            return next(csrfErr);
          }
          const images = [];
          for (const file of files) {
            const type = await fileTypeFromFile(file.path);
            if (!type || !IMAGE_TYPES.has(type.mime)) {
              await discard(files);
              await discard(images);
              return next(badRequest(t('media.invalidFile')));
            }
            const fileName = `${randomToken(16)}.${IMAGE_TYPES.get(type.mime)}`;
            await fsp.rename(file.path, path.join(mediaDir, fileName));
            images.push({ fileName, size: file.size });
          }
          req.images = images;
          next();
        } catch (e) {
          next(e);
        }
      });
    }));
  };
}

/** Removes uploaded images when the request fails after the upload (validation, limits). */
export const discardImages = (req) => discard(req.images ?? []);

/** GET /media/:file — only names this app generated, only image types. */
export function serveMedia(req, res, next) {
  const name = String(req.params.file);
  const match = FILE_NAME.exec(name);
  if (!match) return next();
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', env.isProduction ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.type(CONTENT_TYPES[match[1]]);
  res.sendFile(path.join(mediaDir, name), (err) => {
    if (err && !res.headersSent) next();
  });
}
