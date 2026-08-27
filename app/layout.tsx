import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ??
    requestHeaders.get("host") ??
    "hengce-a-share-quant.togawauika626.chatgpt.site";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "https";
  const imageUrl = `${protocol}://${host}/og.png`;

  return {
    title: "衡策｜A 股量化研究与风险过滤系统",
    description: "免费 A 股行情、本地 SQLite 数据库、每日自动更新、市场状态识别、行业分析、个股评分、T+1 承接确认与策略复盘。",
    openGraph: {
      title: "衡策｜A 股量化研究与风险过滤系统",
      description: "V2 免费数据桌面版",
      type: "website",
      images: [{ url: imageUrl, width: 1200, height: 630, alt: "衡策 V2 免费数据桌面版" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "衡策｜A 股量化研究与风险过滤系统",
      description: "免费行情 · 本地数据库 · 每日自动更新",
      images: [imageUrl],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
