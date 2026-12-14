const path = require("node:path");
const dotenv = require("dotenv");
const { createApp } = require("./app");

dotenv.config({ path: path.join(__dirname, ".env"), quiet: true });
const app = createApp();

if (require.main === module) {
    const port = process.env.PORT || process.env.port || 5000;
    app.listen(port, () => {
        console.log(`AI Chess is listening on port ${port}`);
    });
}

module.exports = app;
