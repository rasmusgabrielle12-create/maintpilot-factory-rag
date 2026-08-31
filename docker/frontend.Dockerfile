FROM node:22-alpine

WORKDIR /app
COPY frontend ./

ENV HOST=0.0.0.0 \
    PORT=3000

EXPOSE 3000
CMD ["npm", "start"]
