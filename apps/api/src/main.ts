import { createApp } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const app = await createApp(config);
await app.listen({ port: config.PORT, host: config.HOST });
