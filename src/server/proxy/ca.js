// ReqMod's own certificate authority. Only the Chrome that ReqMod launches
// trusts it (via --ignore-certificate-errors-spki-list); nothing is installed
// system-wide. Keys are generated natively; node-forge only builds/signs certs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import forge from 'node-forge';

const {pki} = forge;

function serial() {
    // positive 16-byte serial
    return '01' + crypto.randomBytes(15).toString('hex');
}

function rsaPair() {
    return crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: {type: 'spki', format: 'pem'},
        privateKeyEncoding: {type: 'pkcs8', format: 'pem'},
    });
}

function createCA() {
    const {publicKey, privateKey} = rsaPair();
    const cert = pki.createCertificate();
    cert.publicKey = pki.publicKeyFromPem(publicKey);
    cert.serialNumber = serial();
    cert.validity.notBefore = new Date(Date.now() - 24 * 3600e3);
    cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 24 * 3600e3);
    const attrs = [{name: 'commonName', value: 'ReqMod Local CA'}, {name: 'organizationName', value: 'ReqMod (this computer only)'}];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.setExtensions([
        {name: 'basicConstraints', cA: true, critical: true},
        {name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true, critical: true},
        {name: 'subjectKeyIdentifier'},
    ]);
    cert.sign(pki.privateKeyFromPem(privateKey), forge.md.sha256.create());
    return {certPem: pki.certificateToPem(cert), keyPem: privateKey};
}

export function loadOrCreateCA(dir) {
    fs.mkdirSync(dir, {recursive: true, mode: 0o700});
    const certFile = path.join(dir, 'ca.pem');
    const keyFile = path.join(dir, 'ca.key');
    let caCertPem, caKeyPem;
    if (fs.existsSync(certFile) && fs.existsSync(keyFile)) {
        caCertPem = fs.readFileSync(certFile, 'utf8');
        caKeyPem = fs.readFileSync(keyFile, 'utf8');
    } else {
        ({certPem: caCertPem, keyPem: caKeyPem} = createCA());
        fs.writeFileSync(keyFile, caKeyPem, {mode: 0o600});
        fs.writeFileSync(certFile, caCertPem, {mode: 0o644});
    }

    const x509 = new crypto.X509Certificate(caCertPem);
    const spki = crypto.createHash('sha256').update(x509.publicKey.export({type: 'spki', format: 'der'})).digest('base64');

    const caCert = pki.certificateFromPem(caCertPem);
    const caKey = pki.privateKeyFromPem(caKeyPem);
    // One leaf key for every host: RSA generation is the slow part, signing is cheap
    const leaf = rsaPair();
    const leafPub = pki.publicKeyFromPem(leaf.publicKey);
    const cache = new Map();

    function certFor(host) {
        host = String(host).toLowerCase();
        if (cache.has(host)) return cache.get(host);
        const cert = pki.createCertificate();
        cert.publicKey = leafPub;
        cert.serialNumber = serial();
        cert.validity.notBefore = new Date(Date.now() - 24 * 3600e3);
        cert.validity.notAfter = new Date(Date.now() + 365 * 24 * 3600e3);
        cert.setSubject([{name: 'commonName', value: host}]);
        cert.setIssuer(caCert.subject.attributes);
        cert.setExtensions([
            {name: 'basicConstraints', cA: false},
            {name: 'keyUsage', digitalSignature: true, keyEncipherment: true},
            {name: 'extKeyUsage', serverAuth: true},
            {name: 'subjectAltName', altNames: [net.isIP(host) ? {type: 7, ip: host} : {type: 2, value: host}]},
        ]);
        cert.sign(caKey, forge.md.sha256.create());
        const out = {cert: pki.certificateToPem(cert) + caCertPem, key: leaf.privateKey};
        if (cache.size > 2000) cache.delete(cache.keys().next().value);
        cache.set(host, out);
        return out;
    }

    return {caCertPem, spki, certFor};
}
