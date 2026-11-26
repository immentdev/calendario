// Chiave di test (non è un segreto reale): 32 byte in base64.
process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
