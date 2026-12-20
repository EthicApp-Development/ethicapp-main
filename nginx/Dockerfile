FROM nginx:1.30-alpine

COPY conf.d/default.conf.template /etc/nginx/default.conf.template
COPY conf.d/maintenance.conf.template /etc/nginx/maintenance.conf.template
COPY conf.d/root-sign-in.conf conf.d/root-moved.conf conf.d/root-moved-maintenance.conf /etc/nginx/ethicapp/
COPY lib /usr/local/lib/ethicapp-nginx
COPY docker-entrypoint.d /docker-entrypoint.d
COPY static /usr/share/nginx/html/static
RUN chmod +x /docker-entrypoint.d/*.sh
