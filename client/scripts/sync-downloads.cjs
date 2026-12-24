const fs = require('fs');
const path = require('path');

const distElectronDir = path.resolve(__dirname, '..', 'dist-electron');
const downloadsDir = path.resolve(__dirname, '..', '..', 'downloads');

console.log('🔄 Syncing built executables to website downloads directory...');
console.log('From:', distElectronDir);
console.log('To:  ', downloadsDir);

if (!fs.existsSync(downloadsDir)) {
  fs.mkdirSync(downloadsDir, { recursive: true });
}

if (!fs.existsSync(distElectronDir)) {
  console.warn('⚠️ dist-electron directory does not exist yet. Run electron build first.');
  process.exit(0);
}

const files = fs.readdirSync(distElectronDir);
let syncedCount = 0;

for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  if (['.exe', '.appx', '.appimage', '.deb', '.gz', '.zip'].includes(ext)) {
    const srcFile = path.join(distElectronDir, file);
    const destFile = path.join(downloadsDir, file);
    try {
      fs.copyFileSync(srcFile, destFile);
      const stat = fs.statSync(destFile);
      const mb = (stat.size / (1024 * 1024)).toFixed(2);
      console.log(`✅ Synced: ${file} (${mb} MB) -> ${destFile}`);
      syncedCount++;
    } catch (err) {
      console.error(`❌ Failed to sync ${file}:`, err.message);
    }
  }
}

// Also sync Android Play Store, Admin Edition & Wear OS AAB / APK if built locally
const androidStandardAab = path.resolve(__dirname, '..', 'android', 'app', 'build', 'outputs', 'bundle', 'standardRelease', 'app-standard-release.aab');
const androidLegacyAab = path.resolve(__dirname, '..', 'android', 'app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab');
const androidStandardApk = path.resolve(__dirname, '..', 'android', 'app', 'build', 'outputs', 'apk', 'standard', 'release', 'app-standard-release.apk');
const androidLegacyApk = path.resolve(__dirname, '..', 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const androidAdminApk = path.resolve(__dirname, '..', 'android', 'app', 'build', 'outputs', 'apk', 'admin', 'release', 'app-admin-release.apk');
const wearAab = path.resolve(__dirname, '..', 'android', 'wear', 'build', 'outputs', 'bundle', 'release', 'wear-release.aab');
const wearApk = path.resolve(__dirname, '..', 'android', 'wear', 'build', 'outputs', 'apk', 'release', 'wear-release.apk');

const pickFirst = (...candidates) => candidates.find((p) => fs.existsSync(p)) || candidates[0];

for (const [srcFile, destName] of [
  [pickFirst(androidStandardAab, androidLegacyAab), 'ProtutechChat-PlayStore.aab'],
  [pickFirst(androidStandardApk, androidLegacyApk), 'ProtutechChat-Android.apk'],
  [androidAdminApk, 'ProtutechChat-Admin.apk'],
  [wearAab, 'ProtutechChat-WearOS-PlayStore.aab'],
  [wearApk, 'ProtutechChat-WearOS.apk'],
]) {
  if (fs.existsSync(srcFile)) {
    const destFile = path.join(downloadsDir, destName);
    try {
      fs.copyFileSync(srcFile, destFile);
      const mb = (fs.statSync(destFile).size / (1024 * 1024)).toFixed(2);
      console.log(`✅ Synced: ${destName} (${mb} MB) -> ${destFile}`);
      syncedCount++;
    } catch (err) {
      console.error(`❌ Failed to sync ${destName}:`, err.message);
    }
  }
}

// Write version manifest into downloads directory for client auto-updater & website
const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
const versionManifest = {
  version: packageJson.version,
  updatedAt: new Date().toISOString(),
  downloads: {
    setupExe: '/downloads/ProtutechChat-Setup.exe',
    portableExe: '/downloads/ProtutechChat-Portable.exe',
    storeAppx: '/downloads/ProtutechChat-Store.appx',
    linuxAppImage: '/downloads/ProtutechChat.AppImage',
    linuxDeb: '/downloads/ProtutechChat.deb',
    androidPlayStoreAab: '/downloads/ProtutechChat-PlayStore.aab',
    androidApk: '/downloads/ProtutechChat-Android.apk',
    androidAdminApk: '/downloads/ProtutechChat-Admin.apk',
    wearOsPlayStoreAab: '/downloads/ProtutechChat-WearOS-PlayStore.aab',
    wearOsApk: '/downloads/ProtutechChat-WearOS.apk',
  },
  microsoftStoreUrl: 'https://apps.microsoft.com/detail/ProtutechChat',
};

fs.writeFileSync(path.join(downloadsDir, 'version.json'), JSON.stringify(versionManifest, null, 2));
console.log('✅ Generated downloads/version.json manifest.');

// Also publish lightweight GitHub OTA UI bundle (<2MB) to repo root /ota-bundle so desktop OTA updates directly from GitHub
const clientDistDir = path.resolve(__dirname, '..', 'dist');
const otaBundleDir = path.resolve(__dirname, '..', '..', 'ota-bundle');
if (fs.existsSync(path.join(clientDistDir, 'index.html')) && fs.existsSync(path.join(clientDistDir, 'assets'))) {
  fs.rmSync(otaBundleDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(otaBundleDir, 'assets'), { recursive: true });
  fs.copyFileSync(path.join(clientDistDir, 'index.html'), path.join(otaBundleDir, 'index.html'));
  const assetFiles = fs.readdirSync(path.join(clientDistDir, 'assets'));
  for (const f of assetFiles) {
    const src = path.join(clientDistDir, 'assets', f);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(otaBundleDir, 'assets', f));
    }
  }
  // Copy bundled local AI models (MediaPipe Selfie Segmenter + Silero VAD v5 ONNX/WASM) into OTA bundle
  for (const subDir of ['mediapipe', 'vad']) {
    const srcSub = path.join(clientDistDir, subDir);
    if (fs.existsSync(srcSub)) {
      const destSub = path.join(otaBundleDir, subDir);
      fs.mkdirSync(destSub, { recursive: true });
      for (const f of fs.readdirSync(srcSub)) {
        const srcFile = path.join(srcSub, f);
        if (fs.statSync(srcFile).isFile()) {
          fs.copyFileSync(srcFile, path.join(destSub, f));
        }
      }
    }
  }
  if (fs.existsSync(path.join(clientDistDir, 'updater.js'))) {
    fs.copyFileSync(path.join(clientDistDir, 'updater.js'), path.join(otaBundleDir, 'updater.js'));
  }
  const otaVersionPayload = {
    version: packageJson.version,
    updatedAt: new Date().toISOString(),
    buildTime: Date.now(),
    assets: assetFiles.filter((f) => /\.(js|css)$/i.test(f)),
  };
  fs.writeFileSync(path.join(otaBundleDir, 'version.json'), JSON.stringify(otaVersionPayload, null, 2));
  console.log(`✅ Synced GitHub OTA bundle v${packageJson.version} (${assetFiles.length} assets) -> ${otaBundleDir}`);
}

console.log(`🎉 Total binaries synced: ${syncedCount}`);
