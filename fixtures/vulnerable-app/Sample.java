package com.reviba.example;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.io.IOException;

public class Sample {
    private Connection db;

    public ResultSet findUser(String username) throws Exception {
        // Vulnerability: SQL Injection via Statement concatenation
        Statement stmt = db.createStatement();
        String query = "SELECT * FROM accounts WHERE username = '" + username + "'";
        return stmt.executeQuery(query);
    }

    public void runMaintenanceScript(String scriptName) throws IOException {
        // Vulnerability: Command Injection via Runtime.getRuntime().exec
        Runtime.getRuntime().exec("sh " + scriptName);
    }
}
