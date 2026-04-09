# Use Node 20 LTS for better compatibility with better-sqlite3
FROM node:20-alpine

# better-sqlite3 needs to compile native code → install build tools
RUN apk add --no-cache python3 make g++

# Working directory
WORKDIR /app

# Copy dependencies first (for Docker layer caching)
COPY package*.json ./
RUN npm ci --only=production

# Copy application code
COPY . .

# Create data directory for SQLite database
RUN mkdir -p /app/data

# Expose the port Express listens on
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3000/api/products', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Start the application
CMD ["node", "app.js"]
