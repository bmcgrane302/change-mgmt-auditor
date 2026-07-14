FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY src ./src
COPY mock-server ./mock-server

ENV OUTPUT_PATH=/app/data/results.json
VOLUME ["/app/data"]

ENTRYPOINT ["node", "src/run.js"]
