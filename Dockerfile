# Étape de build : dépendances complètes et compilation TypeScript.
FROM node:24-bookworm-slim AS build
WORKDIR /usr/src/app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY @types @types
COPY src src
RUN npm run build

# Image de test (docker build --target test) : dist et devDependencies, pour lancer mocha.
FROM build AS test
CMD ["npm", "test"]

# Image finale : dépendances de production et dist uniquement, utilisateur non-root.
FROM node:24-bookworm-slim
WORKDIR /usr/src/app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /usr/src/app/dist dist
# Stockage local par défaut (<cwd>/storage) : doit être accessible en écriture à l'utilisateur node.
RUN mkdir -p storage && chown node:node storage
USER node
EXPOSE 8081
CMD ["node", "dist/server.js"]
