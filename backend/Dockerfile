# Imagen base ligera de Node 18
FROM node:18-alpine

# better-sqlite3 necesita compilar código nativo → necesitamos python3 + build tools
RUN apk add --no-cache python3 make g++

# Directorio de trabajo dentro del contenedor
WORKDIR /app

# Copia dependencias primero (cache layer)
COPY package*.json ./
RUN npm install

# Copia el resto del código
COPY . .

# Crea la carpeta donde vivirá la DB SQLite (el volumen se monta aquí)
RUN mkdir -p /app/data

# Puerto que escucha Express
EXPOSE 3000

# Arranca la aplicación
CMD ["node", "app.js"]