import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.almufassir.muadhin",
  appName: "مؤذن ومصحف المفسر الذكي",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
  plugins: {
    LocalNotifications: {
      iconColor: "#14532D",
      sound: "adhan_makkah.mp3",
    },
  },
};

export default config;
