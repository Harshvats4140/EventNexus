#!/usr/bin/env node
/**
 * EventNexus Multi-Core Round-Robin Cluster Load Balancer (Powered by Ascent Circle)
 *
 * Usage:
 *   npm run start:cluster
 *   WORKERS=4 node server/cluster.js
 *
 * Features:
 *  - Forks worker processes across CPU cores with OS/Node round-robin load balancing
 *  - Runs the background reminder scheduler on ONLY Worker #1 (zero duplicate emails)
 *  - Automatic zero-downtime worker respawn on unexpected crashes
 *  - Graceful draining on SIGTERM / SIGINT
 */
const cluster = require("cluster");
const os = require("os");
const path = require("path");

const availableCpus = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
const requested = process.env.WORKERS ? Number(process.env.WORKERS) : Math.min(availableCpus, 4);
const workerCount = Number.isInteger(requested) && requested >= 1 ? requested : Math.min(availableCpus, 4);

if (cluster.isPrimary) {
  let shuttingDown = false;
  let schedulerWorkerId = null;

  // Use Node's round-robin policy across workers for even request distribution
  cluster.schedulingPolicy = cluster.SCHED_RR;

  console.log(`[cluster] EventNexus Load Balancer primary PID ${process.pid} starting ${workerCount} worker(s) across ${availableCpus} CPU(s)...`);

  function forkWorker(isSchedulerHost) {
    const worker = cluster.fork({
      ...process.env,
      ENABLE_SCHEDULER: isSchedulerHost ? "true" : "false"
    });
    if (isSchedulerHost) schedulerWorkerId = worker.id;
    return worker;
  }

  for (let i = 0; i < workerCount; i++) {
    forkWorker(i === 0);
  }

  cluster.on("exit", (worker, code, signal) => {
    const wasScheduler = worker.id === schedulerWorkerId;
    console.warn(`[cluster] Worker ${worker.id} (PID ${worker.process.pid}) exited (code=${code}, signal=${signal}).`);
    if (!shuttingDown) {
      console.log(`[cluster] Respawning replacement worker${wasScheduler ? " (scheduler host)" : ""}...`);
      forkWorker(wasScheduler);
    }
  });

  function shutdownCluster(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[cluster] Received ${signal}. Gracefully draining ${Object.keys(cluster.workers).length} worker(s)...`);
    for (const id of Object.keys(cluster.workers)) {
      cluster.workers[id]?.kill(signal);
    }
    setTimeout(() => process.exit(0), 10000).unref();
  }

  process.on("SIGTERM", () => shutdownCluster("SIGTERM"));
  process.on("SIGINT", () => shutdownCluster("SIGINT"));
} else {
  const { startServer } = require(path.join(__dirname, "app.js"));
  startServer();
}
