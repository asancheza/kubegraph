FROM node:22-bookworm-slim AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM rust:1.96-bookworm AS backend
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src/ src/
RUN cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=backend /app/target/release/kubegraph /usr/local/bin/kubegraph
COPY --from=web /app/web/dist /app/web/dist
WORKDIR /app
ENV BIND_ADDR=0.0.0.0:3100
USER 65532:65532
EXPOSE 3100
ENTRYPOINT ["kubegraph"]
