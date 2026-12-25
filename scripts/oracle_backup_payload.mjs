// Pure encrypted envelope for the existing private Oracle backup transport.
import crypto from 'node:crypto';
const MAX=64*1024*1024,MAX_TABLES=500;
// Every product here except Robot is a PostgreSQL custom-format archive.
export const POSTGRES_PRODUCTS=['ai','farmer','security'];
const PRODUCTS=[...POSTGRES_PRODUCTS,'robot'];
export function sealDatabaseSnapshot(input,publicKey,now=new Date()){
 const required=['action','product','id','snapshot','manifest'];
 if(!input||Object.keys(input).sort().join(',')!==required.sort().join(',')||input.action!=='database-backup'||!PRODUCTS.includes(input.product)||!/^[a-f0-9]{32}$/.test(input.id)||!Array.isArray(input.manifest)||input.manifest.length<1||input.manifest.length>MAX_TABLES)throw Error('Invalid database snapshot');
 if(typeof input.snapshot!=='string'||input.snapshot.length>MAX*1.4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.snapshot))throw Error('Invalid snapshot encoding');
 const plain=Buffer.from(input.snapshot,'base64');
 if(!plain.length||plain.length>MAX||(POSTGRES_PRODUCTS.includes(input.product)&&plain.subarray(0,5).toString()!=='PGDMP'))throw Error('Invalid snapshot format');
 for(const row of input.manifest)if(!row||Object.keys(row).sort().join(',')!=='count,sha256,table'||!/^[a-z][a-z0-9_]{0,62}$/.test(row.table)||!Number.isSafeInteger(row.count)||row.count<0||!/^[a-f0-9]{64}$/.test(row.sha256))throw Error('Invalid snapshot manifest');
 if(new Set(input.manifest.map(r=>r.table)).size!==input.manifest.length)throw Error('Duplicate manifest table');
 if(input.product==='robot'){
  const data=JSON.parse(plain.toString());
  if(!Array.isArray(data.tables)||data.tables.length!==input.manifest.length||new Set(data.tables.map(t=>t.name)).size!==data.tables.length)throw Error('Invalid Robot snapshot');
  if(data.format==='onesa-robot-local-snapshot-v1'){
   if(data.tables.length!==1||data.tables[0].name!=='tasks')throw Error('Invalid local Robot snapshot');
  }else if(data.format!=='onesa-robot-snapshot-v1')throw Error('Invalid Robot snapshot');
  for(const table of data.tables){const row=input.manifest.find(r=>r.table===table.name);if(!row||typeof table.rows_json!=='string'||!Array.isArray(JSON.parse(table.rows_json))||JSON.parse(table.rows_json).length!==row.count||crypto.createHash('sha256').update(table.rows_json).digest('hex')!==row.sha256||typeof table.schema!=='string'||!table.schema.startsWith('CREATE TABLE '))throw Error('Robot manifest mismatch');}
 }
 const publicObject=crypto.createPublicKey(publicKey);if(publicObject.asymmetricKeyType!=='rsa'||publicObject.asymmetricKeyDetails.modulusLength<2048)throw Error('RSA recovery key required');
 const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
 const meta={format:'onesa-database-backup-v1',product:input.product,id:input.id,key_id:sha(publicKey),created_at:now.toISOString(),snapshot_sha256:sha(plain),manifest:input.manifest};
 const key=crypto.randomBytes(32),nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(Buffer.from(JSON.stringify(meta)));
 const sealed={meta,wrapped_key:crypto.publicEncrypt({key:publicObject,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},key).toString('base64'),nonce:nonce.toString('base64'),body:Buffer.concat([cipher.update(plain),cipher.final()]).toString('base64'),tag:cipher.getAuthTag().toString('base64')};key.fill(0);
 return {object:`.onesa-database-backups/v1/${input.product}/${input.id}.json`,body:Buffer.from(JSON.stringify(sealed)),meta};
}

// One uploaded file per object: a JSON header line, then the ciphertext and its tag.
const MAX_FILE=16*1024*1024;
export const FILE_KEY=/^[0-9a-f-]{36}\/[0-9a-f-]{36}-[0-9a-f]{64}$/;
const sha256=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const oaep=key=>({key,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING});
export function sealFile(product,key,bytes,publicKey,now=new Date()){
 // A product names each file after its own SHA-256, so the name proves the content.
 if(!FILE_KEY.test(key)||!bytes.length||bytes.length>MAX_FILE||sha256(bytes)!==key.slice(-64))throw Error('Invalid uploaded file');
 const publicObject=crypto.createPublicKey(publicKey);
 if(publicObject.asymmetricKeyType!=='rsa'||publicObject.asymmetricKeyDetails.modulusLength<2048)throw Error('RSA recovery key required');
 const secret=crypto.randomBytes(32),nonce=crypto.randomBytes(12);
 const meta={format:'onesa-file-backup-v1',product,key,key_id:sha256(publicKey),created_at:now.toISOString()};
 const wrapped_key=crypto.publicEncrypt(oaep(publicObject),secret).toString('base64');
 const header=Buffer.from(JSON.stringify({meta,wrapped_key,nonce:nonce.toString('base64')})+'\n');
 const cipher=crypto.createCipheriv('aes-256-gcm',secret,nonce);cipher.setAAD(header);
 const body=Buffer.concat([header,cipher.update(bytes),cipher.final(),cipher.getAuthTag()]);
 secret.fill(0);
 return body;
}

export function openFile(body,privateKey,product,key){
 const end=body.indexOf(10)+1;
 if(!FILE_KEY.test(key)||end<2||body.length<=end+16||body.length>MAX_FILE+8192)throw Error('Unverified file copy');
 const header=body.subarray(0,end),{meta,wrapped_key,nonce}=JSON.parse(header);
 if(meta?.format!=='onesa-file-backup-v1'||meta.product!==product||meta.key!==key)throw Error('File copy binding mismatch');
 const secret=crypto.privateDecrypt(oaep(crypto.createPrivateKey(privateKey)),Buffer.from(wrapped_key,'base64'));
 const decipher=crypto.createDecipheriv('aes-256-gcm',secret,Buffer.from(nonce,'base64'),{authTagLength:16});
 decipher.setAAD(header);decipher.setAuthTag(body.subarray(-16));
 const bytes=Buffer.concat([decipher.update(body.subarray(end,-16)),decipher.final()]);
 secret.fill(0);
 if(sha256(bytes)!==key.slice(-64))throw Error('File copy verification failed');
 return bytes;
}

export function openDatabaseSnapshot(body,privateKey,product,expectedCiphertextSha256){
 const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
 if(!Buffer.isBuffer(body)||body.length>MAX*2||!PRODUCTS.includes(product)||!/^[a-f0-9]{64}$/.test(expectedCiphertextSha256)||sha(body)!==expectedCiphertextSha256)throw Error('Unverified archive');
 const envelope=JSON.parse(body),meta=envelope.meta,keyObject=crypto.createPrivateKey(privateKey),publicKey=crypto.createPublicKey(keyObject).export({type:'spki',format:'pem'});
 if(meta?.format!=='onesa-database-backup-v1'||meta.product!==product||!/^[a-f0-9]{32}$/.test(meta.id)||meta.key_id!==sha(publicKey)||!/^[a-f0-9]{64}$/.test(meta.snapshot_sha256)||!Array.isArray(meta.manifest))throw Error('Archive binding mismatch');
 const key=crypto.privateDecrypt({key:keyObject,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},Buffer.from(envelope.wrapped_key,'base64')),nonce=Buffer.from(envelope.nonce,'base64'),tag=Buffer.from(envelope.tag,'base64');
 if(key.length!==32||nonce.length!==12||tag.length!==16)throw Error('Invalid encrypted archive');
 const decipher=crypto.createDecipheriv('aes-256-gcm',key,nonce);decipher.setAAD(Buffer.from(JSON.stringify(meta)));decipher.setAuthTag(tag);const plaintext=Buffer.concat([decipher.update(Buffer.from(envelope.body,'base64')),decipher.final()]);key.fill(0);
 if(!plaintext.length||plaintext.length>MAX||sha(plaintext)!==meta.snapshot_sha256||(POSTGRES_PRODUCTS.includes(product)&&plaintext.subarray(0,5).toString()!=='PGDMP'))throw Error('Snapshot verification failed');
 return {meta,plaintext};
}
