import { S3Client, PutObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const r2 = new S3Client({
  region: "auto",
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
});

export async function uploadToR2(buffer, key, contentType) {
  await r2.send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    })
  );
  return `${process.env.R2_PUBLIC_URL}/${key}`;
}

// A short-lived link the browser can PUT one file to directly (big videos skip the server)
export async function presignUpload(key, contentType, expiresIn = 60 * 60) {
  return getSignedUrl(r2, new PutObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: key, ContentType: contentType }), { expiresIn });
}

// Size of a stored file, or null if it isn't there
export async function storedSize(key) {
  try {
    const head = await r2.send(new HeadObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: key }));
    return head.ContentLength ?? null;
  } catch {
    return null;
  }
}

export function publicUrlFor(key) {
  return `${process.env.R2_PUBLIC_URL}/${key}`;
}

// Extract the R2 object key from a public URL
export function r2KeyFromUrl(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    // Strip leading slash → the key is everything after the origin
    return parsed.pathname.replace(/^\//, "");
  } catch {
    return null;
  }
}

export async function deleteFromR2(key) {
  if (!key) return;
  await r2.send(
    new DeleteObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: key,
    })
  );
}
