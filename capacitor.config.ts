import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.aksmash.tracker',
  appName: 'AKSmash',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    backgroundColor: '#090D16',
    preferredContentMode: 'mobile',
    allowsLinkPreview: false,
  },
  server: {
    iosScheme: 'https',
  },
};

export default config;
