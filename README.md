# Instalacja

	npm install
	echo 'DATABASE_URL="file:./dev.db"' > .env
	npx prisma migrate dev --name init
	npx prisma generate

# Uruchamianie

Wersja developerska:

	npm run dev

Wersja produkcyjna:

	npm ci
	npx prisma generate
	DATABASE_URL="prod.db" npx prisma migrate deploy
	npm run build
	ORIGIN=https://twoja-domena.pl DB_FILE=prod.db PORT=3000 npm start
