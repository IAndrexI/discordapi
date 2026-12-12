import type { CapacitorConfig } from '@capacitor/cli';

const useLiveOta = process.env.CAP_LIVE_OTA === '1';

const config: CapacitorConfig = {
  appId: 'vip.protutech.chat',
  appName: 'ProtutechChat',
  webDir: 'dist',
  ...(useLiveOta
    ? {
        server: {
          url: 'https://chat.protutech.vip/chat/',
          cleartext: false,
        },
      }
    : {}),
  android: {
    allowMixedContent: true,
    backgroundColor: '#090d16',
  },
  ios: {
    contentInset: 'always',
    backgroundColor: '#090d16',
  },
};

export default config;
