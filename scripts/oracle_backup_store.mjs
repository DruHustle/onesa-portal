// Private backup transport. stdin contains secrets/data; stdout is restricted evidence.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {S3Client,PutObjectCommand,GetObjectCommand,ListObjectsV2Command,DeleteObjectCommand} from '@aws-sdk/client-s3';
const MAX=64*1024*1024,PREFIX='.onesa-portal-backups/v1/';
// Matches the retention operated on the VM since November 2026 (90 days).
const RETENTION_DAYS = 90;
const MINIMUM_ARCHIVES = 3;
const PORTAL_ARCHIVE = /^\.onesa-portal-backups\/v1\/[a-f0-9]{32}\.json$/;
// Daily product archives. A product missing here keeps every archive it has.
const PRODUCT_RETENTION_DAYS = {farmer: 30, security: 30};
// Uploaded files, one object each. file_snapshots.py decides what to add and remove.
const FILE_PREFIXES = {'farmer-files': '.onesa-file-backups/v1/farmer/'};
const FILE_PAGES = 60;
function olderArchives(entries, currentObject, now, archive, retentionDays) {
 const timestamps = new Map();
 for (const {Key, LastModified} of entries) {
  if (Key === currentObject || !archive.test(Key) || !(LastModified instanceof Date)) continue;
  const timestamp = LastModified.valueOf();
  if (!Number.isFinite(timestamp)) continue;
  timestamps.set(Key, Math.max(timestamp, timestamps.get(Key) ?? timestamp));
 }
 const eligible = [...timestamps].sort((left, right) =>
  right[1] - left[1] || left[0].localeCompare(right[0]));
 const cutoff = now - retentionDays * 86400000;
 return eligible.slice(MINIMUM_ARCHIVES - 1)
  .filter(([, timestamp]) => timestamp < cutoff)
  .map(([key]) => key);
}
const input=JSON.parse(fs.readFileSync(0,'utf8'));
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const require=value=>{if(!value)throw Error('Backup safety check failed');};
const s3=new S3Client({endpoint:process.env.S3_ENDPOINT,region:process.env.S3_REGION,forcePathStyle:true});
const bucket=process.env.S3_BUCKET;
require(new URL(process.env.S3_ENDPOINT).hostname==='br-red-morning-b9d1sxnz.storage.c-7.eu-central-1.aws.neon.tech'&&bucket);
const get=async key=>{const r=await s3.send(new GetObjectCommand({Bucket:bucket,Key:key}));require(Number(r.ContentLength)<=MAX*2);return Buffer.from(await r.Body.transformToByteArray());};
// Encrypt, store and read back each file. A copy that fails readback is not kept.
async function storeFiles(prefix, files, sealFile, publicKey) {
 const stored = {};
 for (const {key, body} of files) {
  const sealed = sealFile(input.product, key, Buffer.from(body, 'base64'), publicKey);
  const object = prefix + key;
  await s3.send(new PutObjectCommand({Bucket: bucket, Key: object, Body: sealed,
   IfNoneMatch: '*', ServerSideEncryption: 'AES256', ContentType: 'application/octet-stream'}));
  if (digest(await get(object)) !== digest(sealed)) {
   await s3.send(new DeleteObjectCommand({Bucket: bucket, Key: object}));
   throw Error('File copy readback failed');
  }
  stored[key] = sealed.length;
 }
 return stored;
}
async function listFiles(prefix, valid) {
 const files = {};
 let token, pages = 0;
 do {
  const page = await s3.send(new ListObjectsV2Command({Bucket: bucket, Prefix: prefix, ContinuationToken: token}));
  for (const {Key, Size} of page.Contents || []) {
   const key = Key.slice(prefix.length);
   require(Key.startsWith(prefix) && valid.test(key) && Number(Size) > 0);
   files[key] = Number(Size);
  }
  token = page.NextContinuationToken;
  require(++pages <= FILE_PAGES);
 } while (token);
 return files;
}
async function fileAction() {
 const {FILE_KEY, sealFile} = await import('./oracle_backup_payload.mjs');
 require(Object.hasOwn(FILE_PREFIXES, input.product));
 const prefix = FILE_PREFIXES[input.product];
 const publicKey = fs.readFileSync('/recovery/public.pem');
 if (input.action === 'file-inventory') {
  return {key_id: digest(publicKey), files: await listFiles(prefix, FILE_KEY)};
 }
 if (input.action === 'file-backup') {
  require(Array.isArray(input.files) && input.files.length >= 1 && input.files.length <= 100);
  return {files: await storeFiles(prefix, input.files, sealFile, publicKey)};
 }
 require(input.action === 'file-expire' && Array.isArray(input.keys) && input.keys.every(key => FILE_KEY.test(key)));
 for (const key of input.keys) await s3.send(new DeleteObjectCommand({Bucket: bucket, Key: prefix + key}));
 return {removed: input.keys.length};
}
try{
 if(String(input.action).startsWith('file-')){
  console.log(JSON.stringify({passed: true, product: input.product, ...await fileAction()}));
 }else if(input.action==='database-backup'){
  const {sealDatabaseSnapshot}=await import('./oracle_backup_payload.mjs');
  const sealed=sealDatabaseSnapshot(input,fs.readFileSync('/recovery/public.pem'));
  const prefix='.onesa-database-backups/v1/'+input.product+'/';
  let token,total=0,pages=0;const listed=[];do{const page=await s3.send(new ListObjectsV2Command({Bucket:bucket,Prefix:prefix,ContinuationToken:token}));for(const item of page.Contents||[]){total+=Number(item.Size||0);listed.push(item);}token=page.NextContinuationToken;require(++pages<=10);}while(token);
  require(total+sealed.body.length<=64*1024*1024);
  await s3.send(new PutObjectCommand({Bucket:bucket,Key:sealed.object,Body:sealed.body,IfNoneMatch:'*',ServerSideEncryption:'AES256',ContentType:'application/json'}));
  require(digest(await get(sealed.object))===digest(sealed.body));
  // Expire only after the new archive has been read back.
  const days=Object.hasOwn(PRODUCT_RETENTION_DAYS,input.product)?PRODUCT_RETENTION_DAYS[input.product]:null;
  const archive=new RegExp('^'+prefix.replaceAll('.','\\.')+'[a-f0-9]{32}\\.json$');
  let removed=0;
  if(days)for(const key of olderArchives(listed,sealed.object,Date.now(),archive,days)){
   await s3.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));
   removed++;
  }
  const retention=days?{retention_days:days,retention_minimum_archives:MINIMUM_ARCHIVES}:{retention:'NO_AUTOMATIC_DELETION_PENDING_APPROVED_POLICY'};
  console.log(JSON.stringify({passed:true,product:input.product,id:input.id,object_key:sealed.object,ciphertext_sha256:digest(sealed.body),snapshot_sha256:sealed.meta.snapshot_sha256,key_id:sealed.meta.key_id,database_tables:input.manifest.length,off_instance_storage_verified:true,expired_archives_removed:removed,...retention}));
 }else if(input.action==='backup'){
  require(/^[a-f0-9]{32}$/.test(input.id)&&Array.isArray(input.files)&&input.files.length<=1000);
  const dump=Buffer.from(input.dump,'base64');require(dump.subarray(0,5).toString()==='PGDMP'&&dump.length<MAX);
  const objects=[];let total=dump.length;
  for(const file of input.files){require(/^[a-f0-9-]{36}$/.test(file.storage_key));const bytes=await get(file.storage_key);require(bytes.length===file.size&&digest(bytes)===file.sha256);total+=bytes.length;require(total<MAX);objects.push({...file,bytes:bytes.toString('base64')});}
  const publicKey=fs.readFileSync('/recovery/public.pem'),keyId=digest(publicKey),key=crypto.randomBytes(32),nonce=crypto.randomBytes(12);
  const meta={format:'onesa-portal-backup-v1',id:input.id,key_id:keyId,created_at:new Date().toISOString(),database_sha256:digest(dump),objects:objects.length};
  const payload=Buffer.from(JSON.stringify({dump:input.dump,objects,manifest:input.manifest,session_key:process.env.SESSION_KEY}));require(payload.length<MAX*2);
  const cipher=crypto.createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(Buffer.from(JSON.stringify(meta)));
  const sealed={meta,wrapped_key:crypto.publicEncrypt({key:publicKey,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},key).toString('base64'),nonce:nonce.toString('base64'),tag:null,body:null};
  sealed.body=Buffer.concat([cipher.update(payload),cipher.final()]).toString('base64');sealed.tag=cipher.getAuthTag().toString('base64');
  const body=Buffer.from(JSON.stringify(sealed)),object=PREFIX+input.id+'.json';
  await s3.send(new PutObjectCommand({Bucket:bucket,Key:object,Body:body,ServerSideEncryption:'AES256',ContentType:'application/json'}));
  require(digest(await get(object))===digest(body));
  let token,listed=[],pages=0;do{const page=await s3.send(new ListObjectsV2Command({Bucket:bucket,Prefix:PREFIX,ContinuationToken:token}));listed.push(...(page.Contents||[]));token=page.NextContinuationToken;require(++pages<10);}while(token);
  let removed = 0;
  for (const key of olderArchives(listed, object, Date.now(), PORTAL_ARCHIVE, RETENTION_DAYS)) {
   await s3.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));
   removed++;
  }
  console.log(JSON.stringify({passed:true,id:input.id,object_key:object,ciphertext_sha256:digest(body),dump_sha256:digest(dump),object_count:objects.length,source_bytes:total,key_id:keyId,retention_days:RETENTION_DAYS,retention_minimum_archives:MINIMUM_ARCHIVES,expired_archives_removed:removed,off_instance_storage_verified:true}));
 }else if(input.action==='read'){
  require(new RegExp('^'+PREFIX.replaceAll('.','\\.')+'(?:[a-f0-9]{32}\\.json|keys/[a-f0-9]{64}\\.enc)$').test(input.key)||/^\.onesa-database-backups\/v1\/(?:ai|robot|farmer|security)\/[a-f0-9]{32}\.json$/.test(input.key)||/^\.onesa-file-backups\/v1\/farmer\/[0-9a-f-]{36}\/[0-9a-f-]{36}-[0-9a-f]{64}$/.test(input.key));
  const bytes=await get(input.key);
  await new Promise((resolve,reject)=>process.stdout.write(bytes,error=>error?reject(error):resolve()));
 }else if(input.action==='escrow'){
  require(/^[a-f0-9]{64}$/.test(input.key_id));const bytes=Buffer.from(input.ciphertext,'base64');require(bytes.length>100&&bytes.length<16384);
  const object=PREFIX+'keys/'+input.key_id+'.enc';await s3.send(new PutObjectCommand({Bucket:bucket,Key:object,Body:bytes,ServerSideEncryption:'AES256'}));require(digest(await get(object))===digest(bytes));console.log(JSON.stringify({passed:true,escrow_object_key:object,key_id:input.key_id,ciphertext_sha256:digest(bytes)}));
 }else throw Error('Unsupported backup action');
}catch{console.error(JSON.stringify({event:'portal_backup_transport_failed'}));process.exitCode=1;}
