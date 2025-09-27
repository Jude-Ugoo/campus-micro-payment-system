import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { CampusPayment } from "../target/types/campus_payment";
import { PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
	createMint,
	getOrCreateAssociatedTokenAccount,
	mintTo,
	TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { publicKey } from "@coral-xyz/anchor/dist/cjs/utils";

describe("campus-payment", () => {
	// Configure the client to use the local cluster.
	const provider = anchor.AnchorProvider.env();
	anchor.setProvider(provider);
	const program = anchor.workspace.campusPayment as Program<CampusPayment>;

	let mint;
	// let admin;
	let studentTokenAccount;
	let vendorTokenAccount;
	let escrowTokenAccount;
	let campusTreasuryTokenAccount;

	let vendor;

	// PDA addresses
	let globalStatePDA;
	let studentAccountPDA;
	let vendorAccountPDA;
	let escrowPDA;
	let campusTreasuryPDA;

	before(async () => {
		// Generate vendor keypair
		vendor = anchor.web3.Keypair.generate();
		// admin = anchor.web3.Keypair.generate()

		// Airdrop SOL to vendor for account creation fees
		await provider.connection.confirmTransaction(
			await provider.connection.requestAirdrop(
				vendor.publicKey,
				LAMPORTS_PER_SOL
			),
			"confirmed"
		);

		// Airdrop SOL to admin for account creation fees
		// await provider.connection.confirmTransaction(
		// 	await provider.connection.requestAirdrop(
		// 		admin.publicKey,
		// 		LAMPORTS_PER_SOL
		// 	),
		// 	"confirmed"
		// )

		// Create a USDC-like token mint (6 decimals)
		mint = await createMint(
			provider.connection,
			provider.wallet.payer, // Fee Payer
			provider.wallet.publicKey, // Mint Authority
			null, // Freeze authority (null = no freeze authority)
			6 // Decimals
		);
		console.log(" Created mint:", mint.toString());

		// Derive PDA addresses
		[globalStatePDA] = PublicKey.findProgramAddressSync(
			[Buffer.from("global")],
			program.programId
		);

		[studentAccountPDA] = PublicKey.findProgramAddressSync(
			[Buffer.from("student"), provider.wallet.publicKey.toBuffer()],
			program.programId
		);

		[vendorAccountPDA] = PublicKey.findProgramAddressSync(
			[Buffer.from("vendor"), vendor.publicKey.toBuffer()],
			program.programId
		);

		[escrowPDA] = PublicKey.findProgramAddressSync(
			[Buffer.from("escrow")],
			program.programId
		);

		[campusTreasuryPDA] = PublicKey.findProgramAddressSync(
			[Buffer.from("treasury")],
			program.programId
		);

		// Create Associated Token Accounts
		studentTokenAccount = await getOrCreateAssociatedTokenAccount(
			provider.connection,
			provider.wallet.payer, // Fee payer
			mint, // Mint
			provider.wallet.publicKey // Owner
		);

		vendorTokenAccount = await getOrCreateAssociatedTokenAccount(
			provider.connection,
			provider.wallet.payer, // Fee payer
			mint, // Mint
			vendor.publicKey // Owner
		);

		// Create escrow token account (owned by escrow PDA)
		escrowTokenAccount = await getOrCreateAssociatedTokenAccount(
			provider.connection,
			provider.wallet.payer, // Fee payer
			mint, // Mint
			escrowPDA, // Owner (PDA)
			true
		);

		// Create campus treasury token account (owned by treasury PDA)
		campusTreasuryTokenAccount = await getOrCreateAssociatedTokenAccount(
			provider.connection,
			provider.wallet.payer, // Fee payer
			mint, // Mint
			campusTreasuryPDA, // Owner (PDA)
			true
		);

		const balance = await provider.connection.getTokenAccountBalance(
			studentTokenAccount.address
		);
		console.log(
			"Student token balance before minting:",
			balance.value.uiAmount
		);

		// Mint some tokens to student for testing
		await mintTo(
			provider.connection,
			provider.wallet.payer, // Fee Payer
			mint,
			studentTokenAccount.address, // Destination
			provider.wallet.publicKey, // Mint Authority
			10000000 // Amount (10 tokens with 6 decimals = 10,000,000)
		);
		console.log(
			"Student token balance after minting:",
			balance.value.uiAmount
		);
		console.log(
			"Student wallet address:",
			provider.wallet.publicKey.toString()
		);

		console.log(
			"Student token account:",
			studentTokenAccount.address.toString()
		);
		console.log(
			"Vendor token account:",
			vendorTokenAccount.address.toString()
		);

		console.log("=== PDA Addresses ===");
		console.log("Global State PDA:", globalStatePDA.toString());
		console.log("Student Account PDA:", studentAccountPDA.toString());
		console.log("Vendor Account PDA:", vendorAccountPDA.toString());
		console.log("Escrow PDA:", escrowPDA.toString());
		console.log("Campus Treasury PDA:", campusTreasuryPDA.toString());
	});

	it("It initializes global state", async () => {
		const feeRate = 100; // 1% fee (100 basis points)

		await program.methods
			.initialize(new anchor.BN(feeRate))
			.accounts({
				// globalState: globalStatePDA,
				admin: provider.wallet.publicKey,
				// systemProgram: SystemProgram.programId
			})
			.rpc();

		const globalState = await program.account.globalState.fetch(
			globalStatePDA
		);
		console.log("Global State initialized:", {
			admin: globalState.admin.toString(),
			feeRate: globalState.feeRate.toString(),
			totalPayments: globalState.totalPayments.toString(),
			totalVolume: globalState.totalVolume.toString(),
		});
	});

	it("Initializes Escrow", async () => {
		await program.methods
			.initializeEscrow()
			.accounts({
				// escrow: escrowPDA,
				authority: provider.wallet.publicKey,
				escrowTokenAccount: escrowTokenAccount.address,
				// systemProgram: SystemProgram.programId,
			})
			.rpc();

		const escrowAccount = await program.account.escrowAccount.fetch(
			escrowPDA
		);
		console.log("Escrow initialized:", {
			authority: escrowAccount.authority.toString(),
			tokenAccount: escrowAccount.tokenAccount.toString(),
			bump: escrowAccount.bump,
		});
	});

	it("Initializes Student Account", async () => {
		await program.methods
			.initializeStudent()
			.accounts({
				// studentAccount: studentAccountPDA,
				student: provider.wallet.publicKey,
				// systemProgram: SystemProgram.programId
			})
			.rpc();

		const studentAccount = await program.account.studentAccount.fetch(
			studentAccountPDA
		);
		console.log("Student Account initialized:", {
			student: studentAccount.student.toString(),
			totalSpent: studentAccount.totalSpent.toString(),
			paymentCount: studentAccount.paymentCount.toString(),
		});
	});

	it("Registers vendor", async () => {
		const vendorName = "Campus Cafe";

		await program.methods
			.registerVendor(vendorName)
			.accounts({
				// vendorAccount: vendorAccountPDA,
				vendor: vendor.publicKey,
				// systemProgram: SystemProgram.programId,
			})
			.signers([vendor])
			.rpc();

		const vendorAccount = await program.account.vendorAccount.fetch(
			vendorAccountPDA
		);
		console.log("Vendor registered:", {
			vendor: vendorAccount.vendor.toString(),
			name: vendorAccount.name,
			totalEarned: vendorAccount.totalEarned.toString(),
			isActive: vendorAccount.isActive,
		});
	});

	it("Makes payment", async () => {
		const paymentAmount = new anchor.BN(1000000);

		// Check balance before payment
		const studentBalanceBefore =
			await provider.connection.getTokenAccountBalance(
				studentTokenAccount.address
			);
		const vendorBalanceBefore =
			await provider.connection.getTokenAccountBalance(
				vendorTokenAccount.address
			);
		const treasuryBalanceBefore =
			await provider.connection.getTokenAccountBalance(
				campusTreasuryTokenAccount.address
			);

		console.log("=== BEFORE PAYMENT ===");
		console.log("Student balance:", studentBalanceBefore.value.uiAmount);
		console.log("Vendor balance:", vendorBalanceBefore.value.uiAmount);
		console.log("Treasury balance:", treasuryBalanceBefore.value.uiAmount);

		// Make Payment
		const tx = await program.methods
			.makePayment(new anchor.BN(paymentAmount))
			.accounts({
				escrow: escrowPDA,
				globalState: globalStatePDA,
				studentAccount: studentAccountPDA,
				vendorAccount: vendorAccountPDA,
				student: provider.wallet.publicKey,
				vendor: vendor.publicKey,
				escrowTokenAccount: escrowTokenAccount.address,
				studentTokenAccount: studentTokenAccount.address,
				vendorTokenAccount: vendorTokenAccount.address,
				campusTreasury: campusTreasuryTokenAccount.address,
				tokenProgram: TOKEN_PROGRAM_ID,
			})
			// .signers([campusTreasuryPDA])
			.rpc();

		// Wait for transaction confirmation
		await provider.connection.confirmTransaction(tx);

		// Get the new balance after payment
		const studentBalanceAfter =
			await provider.connection.getTokenAccountBalance(
				studentTokenAccount.address
			);
		const vendorBalanceAfter =
			await provider.connection.getTokenAccountBalance(
				vendorTokenAccount.address
			);
		const treasuryBalanceAfter =
			await provider.connection.getTokenAccountBalance(
				campusTreasuryTokenAccount.address
			);
		const escrowBalanceAfter =
			await provider.connection.getTokenAccountBalance(
				escrowTokenAccount.address
			);

		console.log("=== AFTER PAYMENT ===");
		console.log("Student balance:", studentBalanceAfter.value.uiAmount);
		console.log("Vendor balance:", vendorBalanceAfter.value.uiAmount);
		console.log("Treasury balance:", treasuryBalanceAfter.value.uiAmount);
		console.log("Escrow balance:", escrowBalanceAfter.value.uiAmount);

		// Verify the payment logic
		const expectedFee = 0.01; // 1% of 1 token = 0.01
		const expectedVendorReceived = 0.99; // 1 - 0.01 = 0.99

		console.log("=== PAYMENT VERIFICATION ===");
		console.log("Expected fee:", expectedFee);
		console.log("Expected vendor received:", expectedVendorReceived);
		console.log(
			"Actual treasury received:",
			treasuryBalanceAfter.value.uiAmount
		);
		console.log(
			"Actual vendor received:",
			vendorBalanceAfter.value.uiAmount
		);

		// Check updated account states
		const updatedStudentAccount =
			await program.account.studentAccount.fetch(studentAccountPDA);
		const updatedVendorAccount = await program.account.vendorAccount.fetch(
			vendorAccountPDA
		);

		console.log("=== UPDATED ACCOUNT STATES ===");
		console.log(
			"Student total spent:",
			updatedStudentAccount.totalSpent.toString()
		);
		console.log(
			"Student payment count:",
			updatedStudentAccount.paymentCount.toString()
		);
		console.log(
			"Vendor total earned:",
			updatedVendorAccount.totalEarned.toString()
		);

		console.log("Payment completed successfully!");
	});
});
