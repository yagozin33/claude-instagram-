import { getDb } from "@/db";
import { startDiscoveryWorker } from "@/server/discovery/worker";

if (process.env.DISCOVERY_WORKER === "inline") startDiscoveryWorker(getDb());
