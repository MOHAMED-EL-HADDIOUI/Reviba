package main

import (
	"database/sql"
	"fmt"
	"log"
)

const HardcodedAdminToken = "secret_admin_token_go_9999"

type UserService struct {
	db *sql.DB
}

func (s *UserService) GetUserByID(userID string) (*sql.Row, error) {
	// Vulnerability: SQL injection via fmt.Sprintf
	query := fmt.Sprintf("SELECT id, name, email FROM users WHERE id = '%s'", userID)
	row := s.db.QueryRow(query)
	return row, nil
}

func main() {
	log.Println("Reviba Go Test Fixture")
}
