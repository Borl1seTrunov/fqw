FROM node:22-alpine AS deps
WORKDIR /deps
RUN npm install --ignore-scripts --no-audit --no-fund three@0.170.0
FROM nginx:alpine
COPY --from=deps /deps/node_modules/three/build/three.module.min.js /usr/share/nginx/html/vendor/
COPY --from=deps /deps/node_modules/three/examples/jsm/loaders/PLYLoader.js /usr/share/nginx/html/vendor/
COPY --from=deps /deps/node_modules/three/examples/jsm/controls/OrbitControls.js /usr/share/nginx/html/vendor/
COPY --from=deps /deps/node_modules/three/LICENSE /usr/share/nginx/html/vendor/
COPY public/ /usr/share/nginx/html/
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
