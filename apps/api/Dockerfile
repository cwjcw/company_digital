FROM node:24-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@11.20.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/canonical-model/package.json packages/canonical-model/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/permissions/package.json packages/permissions/package.json
COPY packages/plugin-sdk/package.json packages/plugin-sdk/package.json
COPY packages/ai-tool-sdk/package.json packages/ai-tool-sdk/package.json
COPY packages/workflow-sdk/package.json packages/workflow-sdk/package.json
RUN pnpm install --frozen-lockfile

COPY apps/api apps/api
COPY automation/wecom_sync/live_snapshot.py automation/wecom_sync/wecom_snapshot.py /app/automation/wecom_sync/
COPY .agents/skills/extra-logistics-expense-judgment .agents/skills/extra-logistics-expense-judgment
COPY docskill/异常费用/额外运杂费 docskill/异常费用/额外运杂费
COPY data-operations/e10 data-operations/e10
COPY data-operations/tplus data-operations/tplus
COPY data-operations/abnormal-orders data-operations/abnormal-orders
COPY data-operations/sales-deliveries data-operations/sales-deliveries
COPY packages/shared packages/shared
COPY packages/canonical-model packages/canonical-model
COPY packages/contracts packages/contracts
COPY packages/database packages/database
COPY packages/permissions packages/permissions
COPY packages/plugin-sdk packages/plugin-sdk
COPY packages/ai-tool-sdk packages/ai-tool-sdk
COPY packages/workflow-sdk packages/workflow-sdk
RUN pnpm --filter @kdos/canonical-model --filter @tracker/shared --filter @kdos/contracts --filter @kdos/database --filter @kdos/permissions --filter @kdos/plugin-sdk --filter @kdos/ai-tool-sdk --filter @kdos/workflow-sdk build && pnpm --filter @tracker/api build

FROM node:24-bookworm-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-tds python3-pkg-resources python3-requests python3-openpyxl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ARG KDOS_BUILD_SHA=unknown
ENV NODE_ENV=production
ENV KDOS_BUILD_SHA=$KDOS_BUILD_SHA
WORKDIR /app/apps/api

COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/apps/api/node_modules ./node_modules
COPY --from=build /app/apps/api/package.json ./package.json
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/data-operations/e10 /app/data-operations/e10
COPY --from=build /app/automation/wecom_sync /app/automation/wecom_sync
COPY --from=build /app/data-operations/tplus /app/data-operations/tplus
COPY --from=build /app/data-operations/abnormal-orders /app/data-operations/abnormal-orders
COPY --from=build /app/data-operations/sales-deliveries /app/data-operations/sales-deliveries
COPY --from=build /app/packages/shared/package.json /app/packages/shared/package.json
COPY --from=build /app/packages/shared/dist /app/packages/shared/dist
COPY --from=build /app/packages/contracts /app/packages/contracts
COPY --from=build /app/packages/canonical-model /app/packages/canonical-model
COPY --from=build /app/packages/database /app/packages/database
COPY --from=build /app/packages/permissions /app/packages/permissions
COPY --from=build /app/packages/plugin-sdk /app/packages/plugin-sdk
COPY --from=build /app/packages/ai-tool-sdk /app/packages/ai-tool-sdk
COPY --from=build /app/packages/workflow-sdk /app/packages/workflow-sdk

COPY --from=build /app/.agents/skills/extra-logistics-expense-judgment /app/.agents/skills/extra-logistics-expense-judgment
COPY --from=build /app/docskill/异常费用/额外运杂费 /app/docskill/异常费用/额外运杂费
RUN install -d -m 700 -o node -g node /data/work/APIKEY/AI_KEY /data/work/APIKEY/AI_KEY/secrets /data/work/APIKEY/AI_KEY/secrets/deepseek

USER node
EXPOSE 15173
CMD ["node", "dist/main.js"]

# Cache document tools independently of source changes and release SHA.
FROM alpine:3.22 AS document-certificates

FROM node:24-bookworm-slim AS document-base
COPY --from=document-certificates /etc/ssl/cert.pem /etc/ssl/certs/ca-certificates.crt
USER root
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
  && apt-get -o Acquire::https::Timeout=30 -o Acquire::Retries=3 update \
  && apt-get -o Acquire::https::Timeout=30 -o Acquire::Retries=3 install -y --no-install-recommends ca-certificates libreoffice-writer libreoffice-calc libreoffice-impress fonts-noto-cjk fonts-liberation poppler-utils tesseract-ocr tesseract-ocr-chi-sim \
  && rm -rf /var/lib/apt/lists/*

# Isolated conversion runtime; the main API never installs LibreOffice.
FROM document-base AS document-worker
ARG KDOS_BUILD_SHA=unknown
ENV NODE_ENV=production
ENV KDOS_BUILD_SHA=$KDOS_BUILD_SHA
WORKDIR /app/apps/api
COPY --from=build /app /app
USER node
CMD ["node", "dist/modules/knowledge/knowledge.worker.js"]

# This worker keeps the API's existing UID and upload permissions unchanged.
# Only this target reads the centrally owned private project key (read-only bind).
FROM runtime AS abnormal-ai-worker
USER root
ARG KDOS_AI_READ_UID=1001
ARG KDOS_AI_READ_GID=1000
RUN chown -R "$KDOS_AI_READ_UID:$KDOS_AI_READ_GID" /data/work/APIKEY/AI_KEY
USER ${KDOS_AI_READ_UID}:${KDOS_AI_READ_GID}
CMD ["node", "dist/modules/extra-logistics/extra-logistics-ai.worker.js"]
