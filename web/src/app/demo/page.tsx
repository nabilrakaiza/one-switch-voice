import type { Metadata } from "next";
import { Talker } from "@/components/Talker";

export const metadata: Metadata = { title: "One-switch talker · demo" };

/** For judges and the booth: the user's screen plus a simulated device and how the learning works. */
export default function DemoScreen() {
  return <Talker view="demo" />;
}
