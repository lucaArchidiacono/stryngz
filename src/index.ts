#!/usr/bin/env node
import { run } from "./cli/program.js";

// `stryngz models | head` closes stdout early; that is not an error.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

void run(process.argv);
