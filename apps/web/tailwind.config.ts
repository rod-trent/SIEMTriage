import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0b0d10",
        panel: "#13171c",
        border: "#222831",
        muted: "#7d8590",
        text: "#e6edf3",
        tp: "#f85149",
        fp: "#3fb950",
        bp: "#56d364",
        deep: "#d29922",
      },
    },
  },
  plugins: [],
} satisfies Config;
