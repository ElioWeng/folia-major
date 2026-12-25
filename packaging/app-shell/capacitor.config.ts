import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.elioweng.folia',
  appName: 'Folia',
  webDir: 'www',
  backgroundColor: '#0b0b10',
  ios: {
    contentInset: 'never',
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    backgroundColor: '#0b0b10',
    allowMixedContent: true,
  },
  server: {
    url: 'https://foliamusic.dpdns.org/',
    cleartext: false,
  },
};

export default config;
