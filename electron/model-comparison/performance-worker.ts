import { parentPort, workerData } from 'node:worker_threads';
import { measureLocalDatabaseFile } from './adapter';

parentPort?.postMessage(measureLocalDatabaseFile(workerData));
